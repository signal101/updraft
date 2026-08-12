// LiveMap — MapLibre GL canvas for /live. maplibre-gl + its CSS are dynamically
// imported so the main bundle stays clean (route-level code-split per
// design.md §5). All overlay data arrives as GeoJSON sources (never DOM
// markers); radar is a stack of raster tile sources cross-faded by opacity.

import { memo, useEffect, useRef, useState } from 'react';
import type { FeatureCollection, Geometry } from 'geojson';
import type { Map as MLMap, AttributionControl, LngLat, Point, PointLike } from 'maplibre-gl';
import { radarTileUrl, modeVisibility, SPC_CAT_COLORS, SPC_CAT_DN, SPC_PROB_COLORS, LSR_COLORS, THREAT } from '@/lib/map-utils';
import type { SpcProbKind } from '@/lib/map-utils';
import type { BasemapId, LiveMode, RadarFrame } from '@/lib/map-utils';
import { planLoopRoll } from '@/lib/loop-roll';
import { LOOP_BASE_MS, LOOP_NOT_READY_RETRY_MS, frameDwellMs, nextFrameIndex } from '@/lib/loop-pacer';
import { adoptTransportCommand } from '@/lib/transport-cmd';
import type { TransportCommand, TransportIndices, TransportSeen, TransportTarget } from '@/lib/transport-cmd';
import { FRAME_HI_ZOOM, FRAME_REGIONS, frameContentSig, frameDoubleBufferOK, frameImageUrl, regionIdsInBounds } from '@/lib/frames';
import { recordTileProxyFailure, recordTileProxySuccess } from '@/lib/tile-proxy';
import { NEXRAD_SITES } from '@/lib/nexrad-sites';
import { RAOB_STATIONS } from '@/lib/raob-stations';
import { nationalTileUrl, serializeRadar, siteById, siteTileUrl } from '@/lib/radar';
import { L2_MAX_ZOOM, L2_MIN_ZOOM, l2TileTemplate } from '@/lib/l2';
import { discQuad, discQuadCoordinates, l2DiscUrl } from '@/lib/l2-disc';
import type { ObsProduct, RadarSource } from '@/lib/radar';
import { buildCoverageRings, loadNexradNetwork } from '@/lib/nexrad-net';
import { PRESS_HOLD_MS, pressHoldComplete, pressHoldMoved, pressHoldProgress } from '@/lib/press-hold';
import { SAT_MAX_ZOOM, glmTileUrl, satFrameTileUrl, satLatestTileUrl } from '@/lib/satellite';
import type { SatFrame } from '@/lib/satellite';
import { MODEL_IMAGE_CORNERS, modelFrameUrl, serializeModel } from '@/lib/models';
import type { ModelSelection } from '@/lib/models';
import type { LiveLayers } from './useLiveData';
import RadarColorbar from './RadarColorbar';

type MaplibreModule = typeof import('maplibre-gl');

let maplibrePromise: Promise<MaplibreModule> | null = null;
function loadMaplibre(): Promise<MaplibreModule> {
  if (!maplibrePromise) {
    maplibrePromise = Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css'),
    ]).then(([m]) => m);
  }
  return maplibrePromise;
}

export type MapHitKind =
  | 'probsevere'
  | 'warning'
  | 'watch'
  | 'mcd'
  | 'sps'
  | 'outlook-cat'
  | 'outlook-torn'
  | 'outlook-hail'
  | 'outlook-wind'
  | 'lsr';

export interface MapHit {
  kind: MapHitKind;
  properties: Record<string, unknown>;
  geometry: Geometry | null;
}

export interface LiveMapData {
  catFc: FeatureCollection | null;
  tornFc: FeatureCollection | null;
  hailFc: FeatureCollection | null;
  windFc: FeatureCollection | null;
  warningsFc: FeatureCollection;
  watchesFc: FeatureCollection;
  mcdFc: FeatureCollection;
  spsFc: FeatureCollection;
  psFc: FeatureCollection | null;
  lsrFc: FeatureCollection | null;
}

export interface HomeMarker {
  lng: number;
  lat: number;
  name: string;
}

export interface LiveMapProps {
  initialView: { lng: number; lat: number; zoom: number };
  layers: LiveLayers;
  /** Saved/geolocated home marker; null = none (CONUS fallback shows none). */
  home: HomeMarker | null;
  labelsVisible: boolean;
  reducedClutter: boolean;
  frames: RadarFrame[];
  /** T3: transport-driven panes deliver the frame index through
   * `transportCmd` (below) instead — these scalar index props are the
   * LEGACY channel for panes without an in-map pacer (ComparePane), which
   * still re-render the map per tick exactly as before. */
  radarActive?: number;
  /** National loop on/off — off pins the loop to the latest frame. */
  loopEnabled: boolean;
  /** Which radar product/site is on the map (drives the raster source). */
  radar: RadarSource;
  /** Bumps every 2 min in site mode to re-key the `-0` latest-scan source. */
  siteTick: number;
  /** A/B frame-engine readiness gate (v14 Wave 8): LiveMap sets engineOn
   * while the double-buffered national frame engine is mounted and adds
   * each frame stamp as its images finish loading into a buffer; the
   * owner's play loop HOLDS the current frame until the next frame's stamp
   * is ready (never tears). engineOn=false → ungated (tile path /
   * single-buffer fallback). */
  frameGate?: { engineOn: boolean; ready: Set<string> };
  /** Wave 3A/3B: engine tile choice for single-site mode — 'l2' mounts
   * /api/l2 tiles, 'iem' the RIDGE mosaic (fallback AND the underlay while a
   * cold volume downloads — the map is never blank), 'none' nothing. */
  l2Tiles: 'l2' | 'iem' | 'none';
  /** L2 volume time ISO — re-keys the raster source on volume swaps. */
  l2VolumeTime: string | null;
  /** Wave 3B: selected elevation cut (1-based) for L2 site tiles. */
  l2Tilt: number;
  /** Wave 3B site loop: READY archive frames (ascending) to stack as
   * per-volume raster layers; empty/1 → single latest-volume source. */
  l2Frames: readonly { vol: string; time: string; ready: boolean }[];
  /** Active site loop frame index (into l2Frames). Legacy channel — see
   * radarActive. */
  l2FrameActive?: number;
  /** Basemap selection (dark CARTO / Esri satellite). */
  basemap: BasemapId;
  /** Fires when the satellite basemap sustains tile errors — the owner falls
   * back to dark and tells the user. */
  onBasemapError: () => void;
  /** Active top-level mode (v11 Wave 1B) — gates which feature families are
   * visible; every mode's sources stay mounted (visibility:none, never
   * removed on a mode switch). */
  mode: LiveMode;
  /** OBS-mode product (MRMS Q2 precip / echo tops). */
  obs: ObsProduct;
  /** OBS-mode composite-reflectivity backdrop (default OFF). */
  obsBackdrop: boolean;
  /** Bumps every 2 min in OBS mode so the `ud-obs-single` "latest" MRMS/EET
   * source re-keys and fresh tiles flow in (same trick as siteTick). */
  obsTick: number;
  /** RealEarth product id for the SATELLITE-mode ABI layer. */
  satProduct: string;
  /** SATELLITE-mode playlist (one raster source per frame); empty = single
   * latest-image source (times API failure fallback). */
  satFrames: SatFrame[];
  /** Active satellite frame index (transport). Legacy channel — see
   * radarActive. */
  satActive?: number;
  /** GLM lightning overlay on/off (SATELLITE mode). */
  satGlm: boolean;
  /** A satellite frame's tiles 404'd (archive gap) — the owner drops it from
   * the playlist. `latest` = the fallback latest-image source failed. */
  onSatFrameError: (stamp: string) => void;
  /** SOUNDINGS mode: click on an upper-air station marker. */
  onStationSelect: (id: string) => void;
  /** SOUNDINGS mode: DOUBLE-click a station marker → full-window sounding
   * modal (v12 Wave 3C). */
  onStationDblClick?: (id: string) => void;
  /** Active model overlay selection; null = model layer off. */
  model: ModelSelection | null;
  /** Frame valid times (ISO) for the current model run; empty = no data. */
  modelFrames: string[];
  /** Token of the run the server resolved — frame image URLs pin to it so a
   * user-selected (or stale-fallback) run fetches the right GRIB file. */
  modelRunToken: string | null;
  /** Active model frame index (transport). Legacy channel — see
   * radarActive. */
  modelIndex?: number;
  /** 0–1 model raster opacity. */
  modelOpacity: number;
  data: LiveMapData;
  selectedGeometry: Geometry | null;
  fit: { nonce: number; bounds: [number, number, number, number]; padding?: number } | null;
  onMoveEnd: (view: { lng: number; lat: number; zoom: number }) => void;
  /** Inspect results in INSPECT_ORDER priority order — EVERY stacked product
   * at the click point, not just the top one (v14 Wave 7 card stack: a
   * warning on top of a watch + MCD + outlook must page through all of
   * them). Empty array = click on empty map (clear the selection). */
  onHit: (hits: MapHit[]) => void;
  /** Click on a radar site dot → select that site (switches to site mode). */
  onSiteSelect: (id4: string) => void;
  /** RADAR-mode "Site coverage rings" toggle — 230 km range rings + site id
   * labels at zoom ≥5, fetched via the shared nexrad-net client bus. */
  coverageRings: boolean;
  /** RADAR-mode press-and-hold (≥600 ms, ≤10 px travel) completed — the
   * owner snaps to the nearest NEXRAD site (v11 Wave 2A). */
  onPressHold: (lat: number, lon: number) => void;
  onReady: (map: MLMap | null) => void;
  /** Fires when radar tiles actually finish loading — drives the IEM
   * freshness chip (contact time, not frame valid time). */
  onRadarContact: (t: number) => void;
  /** Fires when a model frame image actually loads — drives the model
   * freshness chip. */
  onModelContact: (t: number) => void;
  /** Fires when a model frame image FAILS to load (upstream 400/404 — e.g.
   * RAP 1-h precip has no f00) so the owner can show an honest chip instead
   * of a silent blank map. */
  onModelFrameError: (index: number) => void;
  /** T3: transport command channel. When present, the frame-advance clock
   * runs INSIDE this component (a rAF pacer that swaps frames via
   * setPaintProperty/setLayoutProperty directly — no per-frame React
   * re-render) and the owner publishes play/pause/speed/index-resets by
   * mutating this stable object. Absent → legacy prop-driven indices
   * (ComparePane). */
  transportCmd?: { current: TransportCommand };
  /** T3: the in-map pacer reports the visible index UP through this
   * callback ref so the owner can update its transport UI (dots, clock
   * chip, counts) — the map itself never re-renders per tick. */
  transportTick?: { current: ((index: number) => void) | null };
}

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Press-and-hold radial indicator circumference (r = 15). */
const PRESS_RING_CIRC = 2 * Math.PI * 15;

// Guaranteed-local base style: zero external style dependencies, so the map
// canvas and every data overlay render even when third-party basemap hosts
// are blocked or slow (live.md reliability doctrine). The CARTO dark basemap
// is then added best-effort as plain raster tiles beneath the data stack —
// tile failures degrade to the flat dark ground with a user-facing notice,
// never a dead map. Glyphs come from the MapLibre demo font server and are
// only needed for the ProbSevere text labels; glyph failures are non-fatal.
const BASE_STYLE = {
  version: 8,
  name: 'updraft-ground',
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  sources: {},
  layers: [
    {
      id: 'ud-ground',
      type: 'background',
      paint: { 'background-color': '#0A101D' },
    },
  ],
} as const;

const BASEMAP_ID = 'ud-basemap';
/** Top-most raster: CARTO dark_only_labels — city/road/place labels render
 * ABOVE the radar stack and warning polygons (WeatherFront-style), and still
 * work over the satellite basemap. */
const BASELABELS_ID = 'ud-baselabels';
const BASELABELS_TILES = 'https://basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png';

/** Basemap registry. Dark = CARTO dark_nolabels raster (labels ride the
 * top-most ud-baselabels raster so they render ABOVE radar/warnings);
 * Satellite = Esri World Imagery (NOTE the {z}/{y}/{x} path order — Esri
 * serves row before column). */
const BASEMAPS: Record<BasemapId, { tiles: string; attribution: string; opacity: number; maxzoom: number }> = {
  dark: {
    tiles: 'https://basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors © CARTO',
    opacity: 0.85,
    maxzoom: 19,
  },
  satellite: {
    tiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Esri, Maxar, Earthstar Geographics',
    opacity: 1,
    maxzoom: 17,
  },
};

const SRC = {
  cat: 'ud-outlook-cat',
  torn: 'ud-outlook-torn',
  hail: 'ud-outlook-hail',
  wind: 'ud-outlook-wind',
  watches: 'ud-watches',
  warnings: 'ud-warnings',
  mcd: 'ud-mcd',
  sps: 'ud-sps',
  ps: 'ud-ps',
  lsr: 'ud-lsr',
  raob: 'ud-raob',
  sites: 'ud-sites',
  siteHover: 'ud-site-hover',
  siteSel: 'ud-site',
  coverage: 'ud-coverage',
  selected: 'ud-selected',
  home: 'ud-home',
} as const;

const LYR = {
  catFill: 'ud-outlook-cat-fill',
  catLine: 'ud-outlook-cat-line',
  tornFill: 'ud-outlook-torn-fill',
  tornLine: 'ud-outlook-torn-line',
  hailFill: 'ud-outlook-hail-fill',
  hailLine: 'ud-outlook-hail-line',
  windFill: 'ud-outlook-wind-fill',
  windLine: 'ud-outlook-wind-line',
  watchFill: 'ud-watches-fill',
  watchLine: 'ud-watches-line',
  watchLabel: 'ud-watches-label',
  mcdFill: 'ud-mcd-fill',
  mcdLine: 'ud-mcd-line',
  mcdLabel: 'ud-mcd-label',
  spsFill: 'ud-sps-fill',
  spsLine: 'ud-sps-line',
  warnFill: 'ud-warnings-fill',
  warnLine: 'ud-warnings-line',
  warnZoneLine: 'ud-warnings-zone-line',
  psFill: 'ud-ps-fill',
  psLine: 'ud-ps-line',
  psPoints: 'ud-ps-points',
  psTrend: 'ud-ps-trend',
  psLabels: 'ud-ps-labels',
  lsrPoints: 'ud-lsr-points',
  raobDots: 'ud-raob-dots',
  raobLabels: 'ud-raob-labels',
  siteDots: 'ud-sites-dots',
  siteHoverDot: 'ud-sites-hover',
  siteSelGlow: 'ud-site-glow',
  siteSelDot: 'ud-site-dot',
  siteSelLabel: 'ud-site-label',
  coverageRing: 'ud-coverage-ring',
  coverageLabel: 'ud-coverage-label',
  selectedLine: 'ud-selected-line',
  homeGlow: 'ud-home-glow',
  homeRing: 'ud-home-ring',
  homeDot: 'ud-home-dot',
  homeLabel: 'ud-home-label',
} as const;

/** Inspect priority: topmost/most-specific first. An MCD polygon must win
 * over the outlook contours it overlaps — otherwise clicks inside a
 * mesoscale discussion fall through to the outlook beneath it. */
export const INSPECT_ORDER: Array<[string, MapHitKind]> = [
  [LYR.psPoints, 'probsevere'],
  [LYR.lsrPoints, 'lsr'],
  [LYR.psFill, 'probsevere'],
  [LYR.warnFill, 'warning'],
  [LYR.spsFill, 'sps'],
  [LYR.watchFill, 'watch'],
  [LYR.mcdFill, 'mcd'],
  [LYR.tornFill, 'outlook-torn'],
  [LYR.hailFill, 'outlook-hail'],
  [LYR.windFill, 'outlook-wind'],
  [LYR.catFill, 'outlook-cat'],
];

function catColorExpr(): unknown {
  const pairs: unknown[] = [];
  for (const [label, color] of Object.entries(SPC_CAT_COLORS)) {
    pairs.push(label, color);
  }
  // Day 1–3 categorical layers all carry LABEL (verified against live
  // payloads); the DN match is a fallback for LABEL-less features.
  const dnPairs: unknown[] = [];
  for (const [dn, label] of Object.entries(SPC_CAT_DN)) {
    dnPairs.push(Number(dn), SPC_CAT_COLORS[label]);
  }
  return [
    'match',
    ['upcase', ['coalesce', ['get', 'LABEL'], '']],
    ...pairs,
    ['match', ['get', 'DN'], ...dnPairs, ['coalesce', ['get', 'stroke'], '#6B7A90']],
  ];
}

/** SPC probabilistic contours colored by the feature's DN (probability %)
 * with the EXACT official SPC tables (map-utils.SPC_PROB_COLORS, sampled
 * from NOAA's legend service). Unknown/absent DN → upstream fill, then the
 * threat fallback. Fill and line share the hue. */
function probColorExpr(kind: SpcProbKind, fallback: string): unknown {
  const pairs: unknown[] = [];
  for (const [dn, color] of Object.entries(SPC_PROB_COLORS[kind])) {
    pairs.push(Number(dn), color);
  }
  return ['match', ['get', 'DN'], ...pairs, ['coalesce', ['get', 'fill'], fallback]];
}

/** Watch colors match SPC's own watch product (verified from a live
 * WW0538_SAW.kmz: <Style id="TOR">/#FF0000, <Style id="SVR">/#0000FF, 5px
 * line + 31% fill). Feed event strings (api/weather/spcwatch.ts):
 * "Tornado Watch" / "Severe Thunderstorm Watch" — PDS variants keep the
 * same base colors. */
function watchColorExpr(): unknown {
  return [
    'match',
    ['coalesce', ['get', 'event'], ''],
    'Tornado Watch',
    '#FF0000',
    'Severe Thunderstorm Watch',
    '#0000FF',
    '#FF0000',
  ];
}

/** Warning polygons colored by event: tornado red, severe amber, flash flood
 * green, every other curated warning a calm steel blue. */
function warningColorExpr(): unknown {
  return [
    'match',
    ['coalesce', ['get', 'event'], ''],
    'Tornado Warning',
    '#E5484D',
    'Severe Thunderstorm Warning',
    '#F2A93B',
    'Flash Flood Warning',
    '#22E06E',
    '#7FA8C9',
  ];
}

/** LSR dot color by single-letter report type (map-utils.lsrKind mapping). */
function lsrColorExpr(): unknown {
  return [
    'match',
    ['upcase', ['coalesce', ['get', 'type'], '']],
    'T',
    LSR_COLORS.tornado,
    'G',
    LSR_COLORS.wind,
    'H',
    LSR_COLORS.hail,
    'F',
    LSR_COLORS.flood,
    'R',
    LSR_COLORS.flood,
    LSR_COLORS.other,
  ];
}

/** ProbSevere ramp — light yellow → amber → red by probability (__p). Used
 * for hull outlines, markers, and labels alike. */
function psRampExpr(): unknown {
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['get', '__p'], 0],
    0,
    '#F6E27A',
    50,
    '#F2A93B',
    100,
    '#E5484D',
  ];
}

/** Fill opacity ramps with probability: 0.06 + 0.5·(p/100). */
function psFillOpacityExpr(): unknown {
  return ['+', 0.06, ['*', 0.5, ['/', ['coalesce', ['get', '__p'], 0], 100]]];
}

interface CoordReadout {
  x: number;
  y: number;
  lngLat: LngLat;
  copied: boolean;
}

function LiveMap(props: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MLMap | null>(null);
  const mlRef = useRef<MaplibreModule | null>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [readout, setReadout] = useState<CoordReadout | null>(null);
  // Press-and-hold radial progress indicator at the cursor (RADAR mode).
  const [pressIndicator, setPressIndicator] = useState<{ x: number; y: number; progress: number } | null>(null);
  const [basemapDown, setBasemapDown] = useState(false);
  // v14 Wave 6 frame engine health: sustained image-source failures flip the
  // national 1H loop back to the tile stack (honest degradation — a working
  // tile trickle beats a dead frame path when the WMS route is sick).
  const [framesFailed, setFramesFailed] = useState(false);
  const frameErrorsRef = useRef<number[]>([]);
  // v14 Wave 8 frame-engine state. `frameSigRef` = the last desired content
  // sig acted on (the sync guard — updateImage ALWAYS refetches, so opacity
  // ticks / unrelated prop changes must never call it). `frameHiRef` = the
  // regions currently expecting 2048 px hi variants (their failures never
  // count toward framesFailed). `frameBufRef` = the A/B double buffer:
  // while the front set shows frame k, frame k+1 loads into the hidden back
  // set; the loop tick swaps visibility only — atomic across all 15 regions.
  const frameSigRef = useRef('');
  const frameHiRef = useRef<ReadonlySet<number>>(new Set());
  const frameBufRef = useRef<{
    enabled: boolean;
    front: 'a' | 'b';
    bufs: Record<
      'a' | 'b',
      {
        sig: string;
        stamp: string;
        ready: boolean;
        /** Load provenance for targeted per-region retries: the offset, the
         * hi-DPI region set, and the cache-bucket clock used to build this
         * buffer's URLs (retrying with the SAME url keeps the sig valid). */
        offset?: string;
        hiIds?: number[] | null;
        at?: number;
      }
    >;
  }>({
    enabled: false,
    front: 'a',
    bufs: { a: { sig: '', stamp: '', ready: false }, b: { sig: '', stamp: '', ready: false } },
  });
  /** Latest pumpFrames for the once-attached map listeners (init closure). */
  const pumpFramesRef = useRef<(map: MLMap) => void>(() => {});
  /** Throttle for back-buffer load retries after an image error. */
  const frameBufRetryRef = useRef(0);
  /** Crossfade pacing (v15): last swap time + the delayed post-fade re-pump
   * that starts preloading the next frame only after the fade-out finished
   * (loading into a still-fading buffer ghosts the future frame through). */
  const frameLastSwapRef = useRef(0);
  const framePreloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Frame regions whose image load FAILED, keyed `${bufId}:${regionId}`
   * ('s' = the single-buffer set). Drives targeted retries: a failed region
   * must never take the whole 15-region buffer down with it, and a failed
   * region on the VISIBLE buffer must re-fetch when panned back into view. */
  const frameRegionFailRef = useRef<Set<string>>(new Set());
  /** Readiness-cap timer per buffer load: never let one slow region stall a
   * swap forever — in-bounds regions are what the user sees. */
  const frameBufCapRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Per-region hi-DPI failure cooldown (region id → last failure ms). A
   * failed 2048 px render demotes THAT region to std for a while — the hi
   * feature is never dropped, and the loop can't wedge on a region whose
   * hi render keeps timing out. 90 s (was 5 min): the first failure usually
   * means the request raced a cold upstream roll; the std warmer has the
   * bucket hot well within 90 s, so the retry then lands in ~2 s. */
  const frameHiFailRef = useRef<Map<number, number>>(new Map());
  // Basemap health tracking: which kind is applied + sustained tile-error
  // count (refs so the init-closure listener and the swap effect share them).
  const basemapKindRef = useRef<BasemapId>(props.basemap);
  const basemapErrorsRef = useRef(0);
  // Dynamic per-layer attribution (spec C6) — rebuilt when the credit line
  // changes; basemap credit comes from the basemap source itself.
  const attributionRef = useRef<{ ctrl: AttributionControl; text: string } | null>(null);

  // Latest-props refs for map event handlers (attached once).
  const propsRef = useRef(props);
  propsRef.current = props;

  // ------------------------------------------------------------ T3 transport
  // The frame-advance clock lives in THIS component (rAF pacer below), so
  // the active frame index per transport target is internal — a ref, never
  // state (a per-tick state would re-render the whole map per frame). The
  // owner drives it through the transportCmd ref object; legacy panes
  // (ComparePane, no transportCmd) keep riding the scalar index props.
  const cmd0 = props.transportCmd?.current;
  const idxRef = useRef<TransportIndices>({
    national: cmd0 ? cmd0.indices.national : (props.radarActive ?? 0),
    site: cmd0 ? cmd0.indices.site : (props.l2FrameActive ?? 0),
    satellite: cmd0 ? cmd0.indices.satellite : (props.satActive ?? 0),
    model: cmd0 ? cmd0.indices.model : (props.modelIndex ?? 0),
  });
  const cmdSeenRef = useRef<TransportSeen>({ target: undefined, nonce: -1 });
  if (!props.transportCmd) {
    if (props.radarActive != null) idxRef.current.national = props.radarActive;
    if (props.l2FrameActive != null) idxRef.current.site = props.l2FrameActive;
    if (props.satActive != null) idxRef.current.satellite = props.satActive;
    if (props.modelIndex != null) idxRef.current.model = props.modelIndex;
  } else {
    // Adopt external index commands that ride a re-render (e.g. the 5-min
    // roll remap arrives with the new frames prop) so the effects below
    // apply visibility for the REMAPPED frame in this very commit — the
    // clock follows remapIndexOnRoll with no jump and no pause. Jumps that
    // arrive WITHOUT a prop change (paused steppers, play/pause) are
    // adopted + applied by the rAF pacer (same seen-dedupe).
    adoptTransportCommand(cmdSeenRef.current, props.transportCmd.current, idxRef.current);
  }
  const radarIdsRef = useRef<{ layers: string[]; sources: string[] }>({ layers: [], sources: [] });
  const modelIdsRef = useRef<{ layers: string[]; sources: string[] }>({ layers: [], sources: [] });
  const obsIdsRef = useRef<{ layers: string[]; sources: string[] }>({ layers: [], sources: [] });
  const satIdsRef = useRef<{ layers: string[]; sources: string[] }>({ layers: [], sources: [] });
  /** Index → frame stamp for the sat stack (['latest'] in fallback mode) —
   * lets the tile-error listener name the frame that 404'd. */
  const satStampsRef = useRef<string[]>([]);
  /** National loop roll-forward state: source slot i currently holds the
   * frame with this stamp (v11 Wave 2D in-place roll reuse, loop-roll.ts). */
  const radarSlotsRef = useRef<string[]>([]);

  // --------------------------------------------------------------- map init
  useEffect(() => {
    let cancelled = false;
    let map: MLMap | null = null;

    void loadMaplibre().then((m) => {
      if (cancelled || !containerRef.current) return;
      mlRef.current = m;
      const view = propsRef.current.initialView;
      map = new m.Map({
        container: containerRef.current,
        style: BASE_STYLE as never, // inline style — cannot fail to fetch
        center: [view.lng, view.lat],
        zoom: view.zoom,
        attributionControl: false,
        minZoom: 2.5,
        maxZoom: 12,
      });
      mapRef.current = map;
      // Debug handle (opt-in via ?debugmap): lets the verification harness
      // introspect live layers/sources. Harmless no-op in normal use.
      if (typeof window !== 'undefined' && window.location.search.includes('debugmap')) {
        (window as unknown as { __udMap?: typeof map }).__udMap = map;
      }
      // Permanent style-error guard: MapLibre delivers style validation
      // failures (e.g. a rejected layer definition) ASYNC via the 'error'
      // event — never thrown — so without this listener a bad layer silently
      // never renders. (v10.5: this is what hid the radar layers.)
      map.on('error', (e) => console.warn('[ud-style]', e?.error?.message ?? e));
      // Attribution control is added by the dynamic-attribution effect once
      // the map reports ready (it needs the live layer state).
      map.addControl(new m.ScaleControl({ maxWidth: 96, unit: 'imperial' }), 'bottom-right');

      map.on('load', () => {
        if (cancelled || !map) return;
        setupStyle(m, map);
        addBasemap(map, propsRef.current.basemap);
        setLoaded(true);
        // Fade the stack in layer-by-layer, bottom-up (live.md §1 entrance).
        setReady(true);
        propsRef.current.onReady(map);
      });

      // Basemap health: a handful of sustained tile errors from the basemap
      // source means the host is unreachable — surface the degraded state.
      // Satellite failures route to the owner (falls back to dark + user
      // notice); dark failures get the inline degraded chip. Data overlays
      // (NWS/SPC/IEM/proxy) are unaffected and keep rendering.
      map.on('error', (e) => {
        const srcId = (e as { sourceId?: string }).sourceId;
        // Satellite frame tiles 404 on archive gaps — report the frame stamp
        // once so the owner drops it from the playlist (honest chip, no fake
        // frozen frame).
        if (srcId && srcId.startsWith('ud-sat-src-')) {
          const idx = Number(srcId.slice('ud-sat-src-'.length));
          propsRef.current.onSatFrameError(satStampsRef.current[idx] ?? 'latest');
          return;
        }
        // Model frame images 400/404 upstream when a field has no data at
        // that valid time (e.g. RAP 1-h precip f00) — report the frame index
        // so the owner shows the frame-unavailable chip (never a silent
        // blank).
        if (srcId && srcId.startsWith('ud-model-src-')) {
          const idx = Number(srcId.slice('ud-model-src-'.length));
          if (Number.isFinite(idx)) propsRef.current.onModelFrameError(idx);
          return;
        }
        // Frame engine (v14 Wave 6): a frame image should never fail while
        // the WMS route is healthy (the server serves a stale frame before
        // a 502), so sustained failures mean the frame path itself is sick.
        // 4+ within 90 s flips the national 1H loop back to the tile stack.
        // Wave 8: (a) HI-DPI variant failures NEVER count — 2048 px WMS
        // renders are slow upstream (35 s+ uncached) and the std frame stays
        // on screen while they load, so a hi timeout is not engine sickness;
        // (b) recovery is the probe effect in the component (framesFailed is
        // no longer a one-way session latch).
        if (srcId && srcId.startsWith('ud-frame-src-')) {
          const rm = /^ud-frame-src-r(\d+)/.exec(srcId);
          const regionId = rm ? Number(rm[1]) : -1;
          const isHi = regionId >= 0 && frameHiRef.current.has(regionId);
          if (isHi) {
            // (a) hi-DPI variant failures NEVER count toward framesFailed —
            // 2048 px renders are slow upstream (35 s+ uncached) and the std
            // frame stays on screen. Demote THAT region to std for 5 min so
            // the loop can't wedge re-paying timeouts; hi self-heals after.
            frameHiFailRef.current.set(regionId, Date.now());
          }
          // A/B path: a failed region load must be RETRIED — readiness never
          // fires for it, so without a retry the swap gate could hold the
          // loop on frame k forever. TARGETED retry: refetch just the failed
          // region with the buffer's own url (the old sig-clear re-pump
          // refetched ALL 15 regions, thundering 15× the requests per single
          // failure). Throttled 5 s; sustained STD sickness still hits the
          // 4-in-90-s tile fallback below.
          const abm = /^ud-frame-src-r(\d+)-(a|b)$/.exec(srcId);
          if (abm && frameBufRef.current.enabled && map) {
            const bId = abm[2] as 'a' | 'b';
            const st = frameBufRef.current.bufs[bId];
            frameRegionFailRef.current.add(`${bId}:${regionId}`);
            if (st.sig && st.offset && Date.now() - frameBufRetryRef.current > 5_000) {
              frameBufRetryRef.current = Date.now();
              const src = map.getSource(srcId) as
                | { updateImage?: (opts: { url: string; coordinates: number[][] }) => void }
                | undefined;
              const region = FRAME_REGIONS[regionId];
              if (src?.updateImage && region) {
                frameRegionFailRef.current.delete(`${bId}:${regionId}`);
                src.updateImage({
                  url: frameImageUrl(regionId, st.offset as never, st.at ?? Date.now(), st.hiIds?.includes(regionId) ?? false),
                  coordinates: region.coordinates,
                });
              }
            }
          } else if (!abm && regionId >= 0 && map) {
            // Single-buffer set: mark failed; the pump's self-heal retries it.
            frameRegionFailRef.current.add(`s:${regionId}`);
          }
          if (isHi) return;
          const now = Date.now();
          frameErrorsRef.current = frameErrorsRef.current.filter((t) => now - t < 90_000);
          frameErrorsRef.current.push(now);
          if (frameErrorsRef.current.length >= 4) {
            frameErrorsRef.current = [];
            setFramesFailed(true);
          }
          return;
        }
        // Tile-proxy circuit breaker (v11 Wave 2D): radar/OBS/GLM sources
        // should never legitimately 404 (mosaic frames exist one step behind
        // now; the GLM latest product always exists), so sustained tile
        // errors there mean the proxy/origin path is sick — count them; 3 in
        // a row flips the URL builders to direct-origin for 60 s. Satellite
        // FRAME errors are excluded above (archive gaps 404 legitimately).
        if (srcId && (srcId.startsWith('ud-radar-src-') || srcId.startsWith('ud-obs-src-') || srcId === 'ud-sat-glm-src')) {
          recordTileProxyFailure();
          return;
        }
        if (srcId !== BASEMAP_ID) return;
        basemapErrorsRef.current += 1;
        if (basemapErrorsRef.current >= 4) {
          basemapErrorsRef.current = 0;
          if (basemapKindRef.current === 'satellite') propsRef.current.onBasemapError();
          else setBasemapDown(true);
        }
      });

      map.on('moveend', () => {
        if (!map) return;
        const c = map.getCenter();
        propsRef.current.onMoveEnd({ lng: c.lng, lat: c.lat, zoom: map.getZoom() });
      });

      // Hi-DPI frame swap (v14 Wave 7): crossing FRAME_HI_ZOOM or panning
      // new regions into view at high zoom re-mounts the viewport's region
      // images at 2048 px. pumpFrames' content sig covers the hi-DPI set, so
      // identical sets never re-sync (updateImage always refetches, so churn
      // would waste SW traffic). A/B path: the hi variants load into the
      // back buffer while the std front frame stays on screen (Wave 8).
      // moveend (not zoomend): pans at constant hi zoom change the region
      // set too, and jumpTo always fires moveend.
      map.on('moveend', () => {
        if (!map) return;
        const p = propsRef.current;
        if (p.radar.kind !== 'national') return;
        if (!frameEngineMounted(map)) return;
        const frames = p.frames;
        if (frames.length === 0 || !frames.every((f) => f.frameOffset)) return;
        pumpFramesRef.current(map);
      });

      // A/B frame engine (v14 Wave 8): buffer load completion. Image sources
      // fire sourcedata 'content' per load; when ALL 15 sources of one
      // buffer report loaded, that buffer is swap-ready — record the stamp
      // in the pacing gate and re-pump (resolves a hold / kicks the next
      // preload). This is what makes loop ticks fetch-free visibility swaps.
      map.on('sourcedata', (e) => {
        if (!map) return;
        const ev = e as { sourceId?: string; sourceDataType?: string };
        if (ev.sourceDataType === 'metadata') return;
        const m = /^ud-frame-src-r\d+-(a|b)$/.exec(ev.sourceId ?? '');
        if (!m) return;
        const buf = frameBufRef.current;
        if (!buf.enabled) return;
        const bId = m[1] as 'a' | 'b';
        const st = buf.bufs[bId];
        if (st.ready || !st.sig) return;
        for (const region of FRAME_REGIONS) {
          if (!map.isSourceLoaded(`ud-frame-src-r${region.id}-${bId}`)) return;
        }
        st.ready = true;
        const gate = propsRef.current.frameGate;
        if (gate && st.stamp) gate.ready.add(st.stamp);
        pumpFramesRef.current(map);
      });

      // Radar contact tracking: report when radar tiles actually load so the
      // IEM freshness chip reflects last successful contact (throttled).
      // sourceDataType 'content' = an actual tile payload arrived; 'metadata'
      // is just the source descriptor. (isSourceLoaded is unreliable here —
      // it can stay false while tiles stream in during animation.)
      let lastRadarContact = 0;
      let lastModelContact = 0;
      map.on('sourcedata', (e) => {
        const ev = e as { sourceId?: string; sourceDataType?: string };
        const srcId = ev.sourceId ?? '';
        if (ev.sourceDataType === 'metadata') return;
        const now = Date.now();
        // OBS-mode MRMS tiles share the IEM host/freshness chip with radar;
        // frame-engine images (v14 Wave 6) count as radar contact too.
        if (srcId.startsWith('ud-radar-src-') || srcId.startsWith('ud-obs-src-') || srcId.startsWith('ud-frame-src-')) {
          // Any tile content contact heals the tile-proxy circuit breaker.
          recordTileProxySuccess();
          if (now - lastRadarContact < 5000) return;
          lastRadarContact = now;
          propsRef.current.onRadarContact(now);
        } else if (srcId.startsWith('ud-model-src-')) {
          if (now - lastModelContact < 5000) return;
          lastModelContact = now;
          propsRef.current.onModelContact(now);
        }
      });

      // Radar site dots take click priority — clicking one selects that site
      // (switches the radar layer to site mode) rather than opening inspect.
      const siteHit = (point: Point): string | null => {
        if (!map || !map.getLayer(LYR.siteDots)) return null;
        const feats = map.queryRenderedFeatures(point, { layers: [LYR.siteDots] });
        const id = feats[0]?.properties?.id4;
        return typeof id === 'string' ? id : null;
      };

      // SOUNDINGS mode station markers (hidden layer → no hits).
      const raobHit = (point: Point): string | null => {
        if (!map || !map.getLayer(LYR.raobDots)) return null;
        const feats = map.queryRenderedFeatures(point, { layers: [LYR.raobDots] });
        const id = feats[0]?.properties?.id;
        return typeof id === 'string' ? id : null;
      };

      // Coverage-ring hit (RADAR mode, rings toggle on): a 5 px box around
      // the click so the 1 px ring line is actually clickable; selecting a
      // ring runs the same site flow as clicking a site dot.
      const coverageHit = (point: Point): string | null => {
        if (!map || !map.getLayer(LYR.coverageRing)) return null;
        if (!propsRef.current.coverageRings || propsRef.current.mode !== 'radar') return null;
        const box: [PointLike, PointLike] = [
          [point.x - 5, point.y - 5],
          [point.x + 5, point.y + 5],
        ];
        const feats = map.queryRenderedFeatures(box, { layers: [LYR.coverageRing] });
        const id = feats[0]?.properties?.id4;
        return typeof id === 'string' ? id : null;
      };

      map.on('click', (e) => {
        if (!map) return;
        if (suppressClickAfterHold) {
          suppressClickAfterHold = false;
          return;
        }
        // SOUNDINGS mode: station-dot clicks select that station's observed
        // RAOB sounding; clicks elsewhere on the map do nothing (observed
        // soundings only — model point soundings were removed).
        if (propsRef.current.mode === 'soundings') {
          const stationId = raobHit(e.point);
          if (stationId) propsRef.current.onStationSelect(stationId);
          return;
        }
        const siteId = siteHit(e.point) ?? coverageHit(e.point);
        if (siteId) {
          propsRef.current.onSiteSelect(siteId);
          return;
        }
        const layerIds = INSPECT_ORDER.map(([id]) => id).filter((id) => map!.getLayer(id));
        const feats = layerIds.length ? map.queryRenderedFeatures(e.point, { layers: layerIds }) : [];
        // Collect EVERY stacked product at the point (all features per layer,
        // in INSPECT_ORDER priority order) — the card stack pages through
        // overlapping warnings/watches/MCDs/outlooks. Dedup lives in
        // alert-cards (tile-boundary duplicates collapse on card id).
        const hits: MapHit[] = [];
        for (const [id, kind] of INSPECT_ORDER) {
          for (const f of feats) {
            if (f.layer.id !== id) continue;
            hits.push({
              kind,
              properties: (f.properties ?? {}) as Record<string, unknown>,
              geometry: (f.geometry as Geometry | null) ?? null,
            });
            if (hits.length >= 16) break; // pathological-stack safety cap
          }
          if (hits.length >= 16) break;
        }
        propsRef.current.onHit(hits);
      });

      // Double-click a station dot (v12 Wave 3C) → full-window sounding
      // modal. doubleClickZoom is disabled in SOUNDINGS mode so the gesture
      // does not also zoom the map.
      map.on('dblclick', (e) => {
        if (!map) return;
        if (propsRef.current.mode !== 'soundings') return;
        const stationId = raobHit(e.point);
        if (stationId) {
          e.preventDefault();
          propsRef.current.onStationDblClick?.(stationId);
        }
      });

      // Pointer cursor over inspectable objects (throttled); hovering a radar
      // site dot brightens it via the hover-highlight source.
      let lastHover = 0;
      let hoveredSite: string | null = null;
      map.on('mousemove', (e) => {
        if (!map) return;
        const now = performance.now();
        if (now - lastHover < 100) return;
        lastHover = now;
        const siteId = siteHit(e.point);
        const stationId = propsRef.current.mode === 'soundings' ? raobHit(e.point) : null;
        if (siteId !== hoveredSite) {
          hoveredSite = siteId;
          const s = siteId ? siteById(siteId) : undefined;
          setSourceData(
            map,
            SRC.siteHover,
            s
              ? {
                  type: 'FeatureCollection',
                  features: [
                    { type: 'Feature', properties: { id4: s.id4 }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } },
                  ],
                }
              : EMPTY_FC,
          );
        }
        const layerIds = INSPECT_ORDER.map(([id]) => id).filter((id) => map!.getLayer(id));
        const feats = layerIds.length ? map.queryRenderedFeatures(e.point, { layers: layerIds }) : [];
        map.getCanvas().style.cursor = feats.length || siteId || stationId ? 'pointer' : '';
      });

      // Right-click / long-press coordinate readout (design.md §8).
      map.on('contextmenu', (e) => {
        e.preventDefault();
        showReadout(e.point, e.lngLat);
      });
      let pressTimer: number | undefined;
      const clearPress = () => {
        if (pressTimer !== undefined) {
          window.clearTimeout(pressTimer);
          pressTimer = undefined;
        }
      };

      // Press-and-hold → nearest NEXRAD site (v11 Wave 2A, RADAR mode, all
      // breakpoints): hold ≥600 ms with ≤10 px travel shows a radial progress
      // indicator at the cursor and fires onPressHold on completion. A drag
      // (pointer travel or map move) cancels, so it never fights pan/zoom.
      // On touch this is the same long-press slot as the coordinate readout —
      // in RADAR mode the nearest-site snap owns it, everywhere else the
      // readout behaves as before.
      let ph: { x: number; y: number; lngLat: LngLat; startAt: number; raf: number } | null = null;
      // A completed hold must not also fire the releasing click's inspect
      // (it would instantly clear any selection the snap just made).
      let suppressClickAfterHold = false;
      const cancelPressHold = () => {
        if (!ph) return;
        cancelAnimationFrame(ph.raf);
        ph = null;
        setPressIndicator(null);
      };
      const tickPressHold = () => {
        if (!ph) return;
        const elapsed = performance.now() - ph.startAt;
        if (pressHoldComplete(elapsed)) {
          const ll = ph.lngLat;
          cancelPressHold();
          // Mode could have changed mid-hold — only RADAR owns the gesture.
          if (propsRef.current.mode === 'radar') {
            suppressClickAfterHold = true;
            propsRef.current.onPressHold(ll.lat, ll.lng);
          }
          return;
        }
        setPressIndicator({ x: ph.x, y: ph.y, progress: pressHoldProgress(elapsed) });
        ph.raf = requestAnimationFrame(tickPressHold);
      };
      const startPressHold = (point: Point, lngLat: LngLat) => {
        if (propsRef.current.mode !== 'radar') return;
        cancelPressHold();
        ph = { x: point.x, y: point.y, lngLat, startAt: performance.now(), raf: 0 };
        setPressIndicator({ x: point.x, y: point.y, progress: 0 });
        ph.raf = requestAnimationFrame(tickPressHold);
      };
      map.on('mousedown', (e) => {
        if (e.originalEvent.button === 0) startPressHold(e.point, e.lngLat);
      });
      map.on('mouseup', cancelPressHold);
      // Unthrottled travel check (the hover handler below is throttled and
      // would let a fast drag slip past the 10 px tolerance).
      map.on('mousemove', (e) => {
        if (ph && pressHoldMoved(e.point.x - ph.x, e.point.y - ph.y)) cancelPressHold();
      });

      map.on('touchstart', (e) => {
        clearPress();
        cancelPressHold();
        if (e.points.length === 1) {
          const point = e.point;
          const lngLat = e.lngLat;
          if (propsRef.current.mode === 'radar') {
            startPressHold(point, lngLat);
          } else {
            pressTimer = window.setTimeout(() => showReadout(point, lngLat), PRESS_HOLD_MS);
          }
        }
      });
      map.on('touchmove', (e) => {
        clearPress();
        if (ph && pressHoldMoved(e.point.x - ph.x, e.point.y - ph.y)) cancelPressHold();
      });
      const endTouchPress = () => {
        clearPress();
        cancelPressHold();
      };
      map.on('touchend', endTouchPress);
      map.on('touchcancel', endTouchPress);
      map.on('movestart', endTouchPress);
    });

    function showReadout(point: Point, lngLat: LngLat) {
      setReadout({ x: point.x, y: point.y, lngLat, copied: false });
    }

    return () => {
      cancelled = true;
      propsRef.current.onReady(null);
      mapRef.current = null;
      if (map) map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep map size honest when the docked panel / sheets change layout.
  useEffect(() => {
    if (!ready || !containerRef.current || !mapRef.current) return;
    const map = mapRef.current;
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [ready]);

  // Basemap switcher: swap the ud-basemap raster source in place (same stack
  // position beneath the data layers). Resets the tile-health counter so a
  // dark→satellite→dark round trip starts fresh.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (basemapKindRef.current === props.basemap && map.getSource(BASEMAP_ID)) return;
    basemapKindRef.current = props.basemap;
    basemapErrorsRef.current = 0;
    setBasemapDown(false);
    addBasemap(map, props.basemap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.basemap]);

  // ------------------------------------------------ frame engine driver
  // v14 Wave 8: the SINGLE entry point for every frame-sync trigger (props
  // effect, roll-forward fast path, moveend hi-DPI swap, back-buffer load
  // completion). Computes the desired content (active frame × bucket ×
  // hi-DPI viewport set) and:
  //   A/B path      — holds the front frame until the back buffer has the
  //                   desired content FULLY loaded, then swaps opacity/
  //                   visibility only (atomic across all 15 regions, zero
  //                   fetches at display time). While the front shows frame
  //                   k the back preloads k+1, so loop ticks are instant.
  //   single-buffer — updateImage on the one set (keeps the old image until
  //                   the new one lands), guarded by the content sig.
  const pumpFrames = (map: MLMap) => {
    if (!frameEngineMounted(map)) return;
    const p = propsRef.current;
    const frames = p.frames;
    const active = effectiveRadarFrame(p.radar, idxRef.current.national, p.loopEnabled, frames.length);
    // Regions in hi-DPI failure cooldown (90 s) are served std instead of
    // re-paying upstream timeouts every load.
    const hiExclude = new Set<number>();
    for (const [id, at] of frameHiFailRef.current) {
      if (Date.now() - at < 90_000) hiExclude.add(id);
      else frameHiFailRef.current.delete(id);
    }
    const d = desiredFrameContent(map, frames, active, Date.now(), hiExclude);
    if (!d) return;
    frameHiRef.current = new Set(d.hiIds ?? []);
    const buf = frameBufRef.current;
    const gate = p.frameGate;

    if (!buf.enabled) {
      // Low-memory/mobile fallback. The sig guard is the whole win here:
      // without it every opacity-slider tick refetched 15 images.
      if (d.sig === frameSigRef.current) {
        // Self-heal: targeted retry for regions whose image failed (the
        // error listener marked them); never a full-set reload.
        const fb = map.getBounds();
        for (const id of regionIdsInBounds(fb.getWest(), fb.getSouth(), fb.getEast(), fb.getNorth())) {
          const key = `s:${id}`;
          if (!frameRegionFailRef.current.has(key)) continue;
          if (Date.now() - frameBufRetryRef.current <= 5_000) break;
          const src = map.getSource(`ud-frame-src-r${id}`) as
            | { updateImage?: (opts: { url: string; coordinates: number[][] }) => void }
            | undefined;
          if (src?.updateImage) {
            frameBufRetryRef.current = Date.now();
            frameRegionFailRef.current.delete(key);
            src.updateImage({
              url: frameImageUrl(id, d.fr.frameOffset ?? 'm10m', Date.now(), d.hiIds?.includes(id) ?? false),
              coordinates: FRAME_REGIONS[id].coordinates,
            });
          }
        }
        return;
      }
      frameSigRef.current = d.sig;
      const nowMs = Date.now();
      for (const region of FRAME_REGIONS) {
        frameRegionFailRef.current.delete(`s:${region.id}`);
        const src = map.getSource(`ud-frame-src-r${region.id}`) as
          | { updateImage?: (opts: { url: string; coordinates: number[][] }) => void }
          | undefined;
        src?.updateImage?.({
          url: frameImageUrl(region.id, d.fr.frameOffset ?? 'm10m', nowMs, d.hiIds?.includes(region.id) ?? false),
          coordinates: region.coordinates,
        });
      }
      return;
    }

    // Prune the pacing gate to the live playlist (stamps roll every 5 min).
    if (gate) {
      const stamps = new Set(frames.map((f) => f.stamp));
      for (const s of [...gate.ready]) if (!stamps.has(s)) gate.ready.delete(s);
    }

    // NOTE: the back id is derived at CALL time — after a swap, the old back
    // IS the front, and writing into it would load k+2 over the visible
    // frame k+1 (a wrong-frame bug the closure form had).
    const backId = () => (buf.front === 'a' ? 'b' : 'a');

    const loadBack = (dd: NonNullable<typeof d>) => {
      const target = backId();
      const nowMs = Date.now();
      // In-bounds regions FIRST — the user sees those land; off-screen
      // regions stream in behind them from the warm server cache.
      const lb = map.getBounds();
      const inB = new Set(regionIdsInBounds(lb.getWest(), lb.getSouth(), lb.getEast(), lb.getNorth()));
      const ordered = [...FRAME_REGIONS].sort(
        (ra, rb) => Number(inB.has(rb.id)) - Number(inB.has(ra.id)),
      );
      for (const region of ordered) {
        frameRegionFailRef.current.delete(`${target}:${region.id}`);
        const src = map.getSource(`ud-frame-src-r${region.id}-${target}`) as
          | { updateImage?: (opts: { url: string; coordinates: number[][] }) => void }
          | undefined;
        src?.updateImage?.({
          url: frameImageUrl(region.id, dd.fr.frameOffset ?? 'm10m', nowMs, dd.hiIds?.includes(region.id) ?? false),
          coordinates: region.coordinates,
        });
      }
      buf.bufs[target] = {
        sig: dd.sig,
        stamp: dd.fr.stamp,
        ready: false,
        offset: dd.fr.frameOffset ?? 'm10m',
        hiIds: dd.hiIds ?? null,
        at: nowMs,
      };
      // Readiness cap (v15): the sourcedata listener marks the buffer ready
      // when ALL 15 regions land — one slow/failed region must not stall the
      // swap forever. At 12 s, if every region currently ON SCREEN arrived,
      // swap anyway (off-screen stragglers keep loading; failures get the
      // error listener's targeted retry). Hard cap 24 s no matter what.
      const armCap = () => {
        if (frameBufCapRef.current) clearTimeout(frameBufCapRef.current);
        frameBufCapRef.current = setTimeout(() => {
          try {
            const st = buf.bufs[target];
            if (!st.sig || st.ready || !frameEngineMounted(map)) return;
            const cb = map.getBounds();
            const need = regionIdsInBounds(cb.getWest(), cb.getSouth(), cb.getEast(), cb.getNorth());
            const arrived = need.every((id) => map.isSourceLoaded(`ud-frame-src-r${id}-${target}`));
            if (arrived || Date.now() - (st.at ?? 0) > 24_000) {
              st.ready = true;
              const g = propsRef.current.frameGate;
              if (g && st.stamp) g.ready.add(st.stamp);
              pumpFramesRef.current(map);
            } else {
              armCap();
            }
          } catch {
            /* map torn down mid-timer — the next mount re-pumps */
          }
        }, 12_000);
      };
      armCap();
    };

    const preloadNext = () => {
      if (!p.loopEnabled || frames.length < 2) return;
      const dn = desiredFrameContent(map, frames, (active + 1) % frames.length, Date.now(), hiExclude);
      if (!dn || buf.bufs[backId()].sig === dn.sig) return; // already loaded/loading
      loadBack(dn);
    };

    let front = buf.bufs[buf.front];
    let back = buf.bufs[backId()];

    if (!front.sig && back.sig && back.ready) {
      // Cold-start promotion (v15): nothing on screen yet but a finished
      // buffer is waiting (e.g. the std precursor of a hi-DPI mount) — show
      // it NOW. Real radar fast beats perfect radar late; the machine below
      // keeps pursuing the desired content in the freed back buffer.
      buf.front = backId();
      applyRadarVisibility(
        map,
        p.layers,
        active,
        p.radar,
        frames,
        modeVisibility(p.mode).radar,
        radarSlotsRef.current,
        buf.front,
      );
      if (gate && back.stamp) gate.ready.add(back.stamp);
      front = buf.bufs[buf.front];
      back = buf.bufs[backId()];
    }

    if (front.sig === d.sig) {
      // Already showing (or loading) the desired frame — opacity ticks and
      // unrelated prop changes land here and cost ZERO fetches.
      // Self-heal (v15): targeted retry for failed in-bounds regions of the
      // VISIBLE buffer (marked by the error listener) — pan-back repair.
      const fb = map.getBounds();
      for (const id of regionIdsInBounds(fb.getWest(), fb.getSouth(), fb.getEast(), fb.getNorth())) {
        const key = `${buf.front}:${id}`;
        if (!frameRegionFailRef.current.has(key)) continue;
        if (!front.offset || Date.now() - frameBufRetryRef.current <= 5_000) break;
        const src = map.getSource(`ud-frame-src-r${id}-${buf.front}`) as
          | { updateImage?: (opts: { url: string; coordinates: number[][] }) => void }
          | undefined;
        if (src?.updateImage) {
          frameBufRetryRef.current = Date.now();
          frameRegionFailRef.current.delete(key);
          src.updateImage({
            url: frameImageUrl(id, front.offset as never, front.at ?? Date.now(), front.hiIds?.includes(id) ?? false),
            coordinates: FRAME_REGIONS[id].coordinates,
          });
        }
      }
      frameSigRef.current = d.sig;
      if (front.ready) preloadNext();
      return;
    }
    if (back.sig === d.sig && back.ready) {
      // k+1 fully buffered → the crossfade swap: the incoming set fades in
      // while the outgoing fades out (opacity transitions — no fetches).
      frameSigRef.current = d.sig;
      buf.front = backId();
      applyRadarVisibility(
        map,
        p.layers,
        active,
        p.radar,
        frames,
        modeVisibility(p.mode).radar,
        radarSlotsRef.current,
        buf.front,
      );
      if (gate && back.stamp) gate.ready.add(back.stamp);
      // Crossfade-aware preload (v15): don't load k+2 into the outgoing
      // buffer while its fade-out is still on screen. After a swap, re-pump
      // once the fade ends (front.sig === d.sig → preloadNext with fresh
      // state); rapid 2×/4× looping skips the wait — responsiveness beats
      // fade purity when frames fly by faster than the fade itself.
      const prevSwapAt = frameLastSwapRef.current;
      frameLastSwapRef.current = Date.now();
      if (Date.now() - prevSwapAt < 600) {
        preloadNext();
      } else {
        if (framePreloadTimerRef.current) clearTimeout(framePreloadTimerRef.current);
        framePreloadTimerRef.current = setTimeout(() => {
          framePreloadTimerRef.current = null;
          try {
            pumpFramesRef.current(map);
          } catch {
            /* map torn down mid-timer */
          }
        }, FRAME_XFADE_MS + 60);
      }
      return;
    }
    // Desired frame not buffered: start (or keep) loading it into the back
    // buffer and HOLD the front frame — a late frame beats a torn one. The
    // sourcedata readiness listener re-pumps when the load completes.
    frameSigRef.current = d.sig;
    if (back.sig !== d.sig) {
      if (!front.sig && d.hiIds && d.hiIds.length > 0) {
        // Cold-mount progressive enhancement (v15): nothing is on screen and
        // the desired frame wants hi-DPI regions (up to a 30 s upstream
        // render, cold). Load the STD variant FIRST — the server warmer
        // keeps it hot, so it lands in ~1-2 s — then let the machine upgrade
        // to hi via the back buffer while std is already visible. Without
        // this a fresh z≥6.5 mount stared at a blank map for the full hi
        // timeout (the "radar shows holes" report).
        if (!back.sig) {
          loadBack({
            fr: d.fr,
            sig: frameContentSig(d.fr.frameOffset ?? 'm10m', Date.now(), null),
            hiIds: null,
          });
        }
        // else: the back buffer holds the std precursor (loading, or ready
        // and about to be promoted by its readiness pump) — don't clobber it
        // with the hi load mid-flight.
        return;
      }
      loadBack(d);
    }
  };
  pumpFramesRef.current = pumpFrames;

  // ------------------------------------------------------------ T3 pacer
  // The frame-advance clock (moved out of Live.tsx): a rAF loop reading the
  // transportCmd ref object — SAME clock-anchored cadence math as the old
  // React scheduler (each step re-anchors off the previous due time, dwell
  // on the newest frame before wrap, national advancement GATED on the A/B
  // frame engine's readiness set). Frame swaps call the same visibility
  // helpers the props effects use (identical paint values — crossfade
  // included), then report the visible index UP via transportTick so the
  // owner updates only its transport UI. This effect never re-renders.
  const readyRef = useRef(ready);
  readyRef.current = ready;
  useEffect(() => {
    let raf = 0;
    let primed = false;
    let due = 0;
    let lastSpeed = 0;
    const countFor = (t: TransportTarget): number => {
      const p = propsRef.current;
      if (t === 'national') return p.frames.length;
      if (t === 'site') return p.l2Frames.length;
      if (t === 'satellite') return p.satFrames.length;
      return p.modelFrames.length;
    };
    /** Apply frame visibility for a target exactly as the props effects do
     * (same helpers, same arguments, same paint values). */
    const applyTransportFrame = (t: TransportTarget) => {
      const map = mapRef.current;
      if (!map || !readyRef.current) return;
      const p = propsRef.current;
      try {
        if (t === 'national' || t === 'site') {
          const active =
            p.radar.kind === 'site'
              ? idxRef.current.site
              : effectiveRadarFrame(p.radar, idxRef.current.national, p.loopEnabled, p.frames.length);
          applyRadarVisibility(
            map,
            p.layers,
            active,
            p.radar,
            p.frames,
            modeVisibility(p.mode).radar,
            radarSlotsRef.current,
            frameBufRef.current.enabled ? frameBufRef.current.front : null,
          );
          // Index changed → pump the A/B buffer machine (sig-guarded, so a
          // no-op unless the desired content actually changed).
          if (p.radar.kind === 'national' && frameEngineMounted(map)) {
            pumpFramesRef.current(map);
          }
        } else if (t === 'model') {
          applyModelVisibility(map, idxRef.current.model, p.modelOpacity, p.model != null && p.modelFrames.length > 0);
        } else {
          applySatVisibility(map, idxRef.current.satellite, p.satGlm, modeVisibility(p.mode).satellite);
        }
      } catch {
        /* style mid-rebuild — the next pump/tick re-applies */
      }
    };
    const step = () => {
      raf = requestAnimationFrame(step);
      const cmd = propsRef.current.transportCmd?.current;
      if (!cmd) return; // legacy prop-driven pane — no in-map pacer
      // External index resets (steppers, dot jumps, roll remaps, playlist
      // resets): adopt + apply immediately (≤1 frame latency), even while
      // paused. A target SWAP also re-primes the cadence (the old scheduler
      // restarted its effect on target change).
      const adoptions = adoptTransportCommand(cmdSeenRef.current, cmd, idxRef.current);
      for (const a of adoptions) {
        applyTransportFrame(a.target);
        if (a.kind === 'target') primed = false;
      }
      if (!cmd.playing || !cmd.target) {
        primed = false;
        lastSpeed = cmd.speed;
        return;
      }
      const count = countFor(cmd.target);
      if (count === 0) {
        primed = false;
        return;
      }
      const baseMs = LOOP_BASE_MS / cmd.speed;
      if (cmd.speed !== lastSpeed) {
        // Speed change mid-play restarts the cadence (old scheduler's
        // effect restarted on its speed dep).
        lastSpeed = cmd.speed;
        primed = false;
      }
      const now = performance.now();
      if (!primed) {
        primed = true;
        due = now + baseMs;
        return;
      }
      if (now < due) return;
      const cur = Math.min(Math.max(0, idxRef.current[cmd.target]), count - 1);
      const next = nextFrameIndex(cur, count);
      if (cmd.target === 'national') {
        // Hold until k+1 is buffered (the A/B frame machine feeds frameGate).
        // A hold re-anchors the clock so the cadence resumes cleanly.
        const gate = propsRef.current.frameGate;
        const stamp = propsRef.current.frames[next]?.stamp;
        if (gate?.engineOn && stamp && !gate.ready.has(stamp)) {
          due = now + LOOP_NOT_READY_RETRY_MS;
          return;
        }
      }
      idxRef.current[cmd.target] = next;
      applyTransportFrame(cmd.target);
      propsRef.current.transportTick?.current?.(next);
      const dwellable = cmd.target === 'national' || cmd.target === 'site';
      due += dwellable ? frameDwellMs(next, count, baseMs) : baseMs;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // Refs only — the pacer reads everything live, never restarts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Frame-engine recovery (v14 Wave 8): framesFailed used to be a one-way
  // latch — 4 hi-variant timeouts in 90 s permanently degraded the 1H loop
  // to the tile stack for the session. While failed, probe one frame URL
  // (15 s first check, then every 60 s); a healthy response flips the
  // engine back on (the radarKey rebuild re-mounts it).
  useEffect(() => {
    if (!framesFailed) return;
    let cancelled = false;
    const probe = () => {
      const off = [...propsRef.current.frames].reverse().find((f) => f.frameOffset)?.frameOffset ?? 'm10m';
      void fetch(frameImageUrl(0, off, Date.now()), { priority: 'low' } as RequestInit)
        .then((r) => {
          if (!cancelled && r.ok) {
            frameErrorsRef.current = [];
            setFramesFailed(false);
          }
        })
        .catch(() => {
          /* still sick — the next interval probes again */
        });
    };
    const first = window.setTimeout(probe, 15_000);
    const id = window.setInterval(probe, 60_000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [framesFailed]);

  // ------------------------------------------------------ radar raster stack
  // National USCOMP n0q = animated loop (frame stack cross-faded by opacity;
  // span presets 1h/3h/6h pick the frame count + stride upstream). Other
  // national products (EET, MRMS Q2) are ONE static "latest" raster source.
  // Single-site RIDGE products are ONE latest-scan (`-0`) source — verified
  // 2026-08: IEM's higher recency indexes return byte-identical copies of the
  // latest scan, so a site loop would be fake. The siteTick re-key every
  // 2 min pulls fresh scans (same trick as the composite's rolling stamp).
  const isLoop = props.radar.kind === 'national' && props.radar.product === 'n0q';
  const isSite = props.radar.kind === 'site';
  const framesKey = isLoop ? props.frames.map((f) => f.stamp).join(',') : '';
  // Site mode also re-keys on L2 engine transitions (downloading → ready →
  // volume swap) so the raster source swaps URLs exactly once per change.
  // T2: the ready bitmask rides the key too — the site loop's single-image
  // frames are MapLibre IMAGE sources, which (unlike tile sources) never
  // retry a failed load, so a frame that flips ready must remount the stack
  // to reveal (the load-gated reveal the tile path got from tile retries).
  const siteKey = `${props.siteTick}|${props.l2Tiles}|${props.l2VolumeTime ?? ''}|${props.l2Tilt}|${props.l2Frames.map((f) => f.vol).join(',')}|${props.l2Frames.map((f) => (f.ready ? '1' : '0')).join('')}`;
  const radarKey = `${serializeRadar(props.radar)}|${framesFailed ? 'tilefallback' : ''}|${isLoop ? framesKey : isSite ? siteKey : 0}`;
  useEffect(() => {
    const map = mapRef.current;
    const m = mlRef.current;
    if (!ready || !map || !m) return;
    const radar = propsRef.current.radar;
    const loop = radar.kind === 'national' && radar.product === 'n0q';
    const frames = propsRef.current.frames;
    // v14 Wave 6 frame engine: the 1H playlist carries frameOffset markers →
    // render 15 regional image sources instead of the tile stack. Pan/zoom
    // costs ZERO requests and a frame swap is one atomic image per region.
    const framePath =
      loop && !framesFailed && frames.length > 0 && frames.every((f) => f.frameOffset);
    // Stack order (live.md §2, WeatherFront pass): basemap → outlook
    // contours → MCD/SPS → watches → RADAR → warnings → ProbSevere/LSR →
    // basemap labels on top. Radar inserts before the warning fill so
    // outlook/watch fills can no longer tint the echoes.
    const before = map.getLayer(LYR.warnFill) ? LYR.warnFill : undefined;

    // Frame-engine fast path: the sources and their URLs are stable per
    // offset, so a playlist slide / active-frame change / opacity tick only
    // PUMPS the buffer machine (sig-guarded — identical content costs zero
    // fetches) — never rebuild the sources per tick.
    if (framePath && frameEngineMounted(map)) {
      const active = effectiveRadarFrame(radar, idxRef.current.national, propsRef.current.loopEnabled, frames.length);
      pumpFrames(map);
      applyRadarVisibility(
        map,
        propsRef.current.layers,
        active,
        radar,
        frames,
        modeVisibility(propsRef.current.mode).radar,
        radarSlotsRef.current,
        frameBufRef.current.enabled ? frameBufRef.current.front : null,
      );
      return;
    }

    // v11 Wave 2D roll-forward reuse: when the loop playlist slides forward
    // (every 5 min), align the new stamps onto the EXISTING source slots
    // (loop-roll.ts) and update only the slot(s) whose stamp changed —
    // source.setTiles in place, else rebuild just that one slot — instead of
    // removing + re-adding all N sources. MapLibre keeps its internal tile
    // cache for every carried-over frame, so a 1-frame roll re-fetches ~1/N
    // of the tiles instead of the whole loop.
    if (loop && frames.length > 0 && radarIdsRef.current.sources.length === frames.length) {
      const plan = planLoopRoll(radarSlotsRef.current, frames.map((f) => f.stamp));
      if (plan.reuse && plan.changed.length < frames.length) {
        for (const slot of plan.changed) {
          const srcId = `ud-radar-src-${slot}`;
          const lyrId = `ud-radar-${slot}`;
          const url = radarTileUrl(plan.slots[slot]);
          const src = map.getSource(srcId) as { setTiles?: (tiles: string[]) => void } | undefined;
          if (src?.setTiles) {
            src.setTiles([url]);
          } else {
            // setTiles unavailable: swap only this changed slot, not the stack.
            if (map.getLayer(lyrId)) map.removeLayer(lyrId);
            if (map.getSource(srcId)) map.removeSource(srcId);
            map.addSource(srcId, { type: 'raster', tiles: [url], tileSize: 256 });
            map.addLayer(
              {
                id: lyrId,
                type: 'raster',
                source: srcId,
                layout: { visibility: 'none' as const },
                // v14 Wave 4: raster-fade-duration 0 — the tile-arrival
                // cross-fade was the perceived zoom/scrub "blink";
                // WeatherFront-style instant swap. Opacity transition stays.
                paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 200 } },
              },
              before,
            );
          }
        }
        // Restore playlist stacking order (oldest bottom → newest top): the
        // recycled slot's layer sat at the bottom of the radar stack.
        frames.forEach((fr) => {
          const slot = plan.slots.indexOf(fr.stamp);
          if (slot < 0) return;
          const lyrId = `ud-radar-${slot}`;
          if (map.getLayer(lyrId)) map.moveLayer(lyrId, before);
        });
        radarSlotsRef.current = plan.slots;
        applyRadarVisibility(
          map,
          propsRef.current.layers,
          effectiveRadarFrame(radar, idxRef.current.national, propsRef.current.loopEnabled, frames.length),
          radar,
          frames,
          modeVisibility(propsRef.current.mode).radar,
          radarSlotsRef.current,
        );
        return;
      }
    }

    // Full rebuild: product/site/frame-count change (or first build).
    for (const id of radarIdsRef.current.layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of radarIdsRef.current.sources) if (map.getSource(id)) map.removeSource(id);
    // The frame engine is (re)decided below — the pacing gate goes dark
    // until/unless the A/B engine mounts again.
    frameBufRef.current.enabled = false;
    if (propsRef.current.frameGate) propsRef.current.frameGate.engineOn = false;
    const layers: string[] = [];
    const sources: string[] = [];
    const addRaster = (lyrId: string, srcId: string, tileUrl: string, hidden = false, zooms?: { minzoom?: number; maxzoom?: number }) => {
      // No source-level attribution here: radar credit is folded into the
      // dynamic per-layer attribution control (spec C6), which only credits
      // IEM while the radar layer is actually visible.
      map.addSource(srcId, { type: 'raster', tiles: [tileUrl], tileSize: 256, ...(zooms ?? {}) });
      map.addLayer(
        {
          id: lyrId,
          type: 'raster',
          source: srcId,
          // Spread-omit the layout key when visible: MapLibre v6 REJECTS
          // `layout: undefined` via async style validation (the layer never
          // enters the style — silent invisibility). Omit the key entirely.
          ...(hidden ? { layout: { visibility: 'none' as const } } : {}),
          // v14 Wave 4: raster-fade-duration 0 — the tile-arrival cross-fade
          // was the perceived zoom/scrub "blink"; WeatherFront swaps instantly.
          paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 200 } },
        },
        before,
      );
      layers.push(lyrId);
      sources.push(srcId);
    };
    // T2: single-image L2 loop frame — mirrors addRaster's layer/paint
    // exactly (same ids, same opacity-0 + 200 ms opacity transition, same
    // instant-swap fade), only the SOURCE is a georeferenced image instead
    // of a tile template. No source zoom bounds: the image transforms
    // client-side at every zoom (that is the point — zero fetches).
    const addDiscFrame = (lyrId: string, srcId: string, url: string, coordinates: [[number, number], [number, number], [number, number], [number, number]]) => {
      map.addSource(srcId, { type: 'image', url, coordinates });
      map.addLayer(
        {
          id: lyrId,
          type: 'raster',
          source: srcId,
          paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 200 } },
        },
        before,
      );
      layers.push(lyrId);
      sources.push(srcId);
    };
    if (framePath) {
      // v14 Wave 6 + Wave 8: mount the regional image engine covering CONUS.
      // The initial URL points at the ACTIVE frame (usually newest).
      // A/B double buffering (Wave 8): TWO source+layer sets per region
      // (30 total, ~30 × 4 MB GPU — bounded); while the front set shows
      // frame k, pumpFrames loads k+1 into the hidden back set and the loop
      // tick swaps visibility only — atomic across all 15 regions, no
      // tearing. Low-memory/mobile devices (frameDoubleBufferOK) keep the
      // single-set updateImage path (the old image still stays on screen
      // until the new one lands — MapLibre semantics).
      const active = effectiveRadarFrame(radar, idxRef.current.national, propsRef.current.loopEnabled, frames.length);
      const fr = frames[active] ?? frames[frames.length - 1];
      const nowMs = Date.now();
      const d = desiredFrameContent(map, frames, active, nowMs);
      const dbl = frameDoubleBufferOK(frameDeviceCaps());
      frameSigRef.current = d?.sig ?? '';
      frameHiRef.current = new Set(d?.hiIds ?? []);
      if (dbl) {
        frameBufRef.current.enabled = true;
        frameBufRef.current.front = 'a';
        frameBufRef.current.bufs = {
          a: { sig: d?.sig ?? '', stamp: fr?.stamp ?? '', ready: false },
          b: { sig: d?.sig ?? '', stamp: fr?.stamp ?? '', ready: false },
        };
        const gate = propsRef.current.frameGate;
        if (gate) {
          gate.engineOn = true;
          gate.ready.clear();
        }
        for (const region of FRAME_REGIONS) {
          for (const b of ['a', 'b'] as const) {
            const srcId = `ud-frame-src-r${region.id}-${b}`;
            const lyrId = `ud-frame-r${region.id}-${b}`;
            map.addSource(srcId, {
              type: 'image',
              url: frameImageUrl(region.id, fr.frameOffset ?? 'm10m', nowMs, d?.hiIds?.includes(region.id) ?? false),
              coordinates: region.coordinates,
            });
            map.addLayer(
              {
                id: lyrId,
                type: 'raster',
                source: srcId,
                ...(b === 'b' ? { layout: { visibility: 'none' as const } } : {}),
                paint: {
                  'raster-opacity': 0,
                  'raster-fade-duration': 0,
                  // v15 crossfade: opacity writes animate over FRAME_XFADE_MS
                  // — the loop morphs old → new instead of pop/flicker.
                  'raster-opacity-transition': { duration: FRAME_XFADE_MS, delay: 0 },
                },
              },
              before,
            );
            layers.push(lyrId);
            sources.push(srcId);
          }
        }
      } else {
        for (const region of FRAME_REGIONS) {
          const srcId = `ud-frame-src-r${region.id}`;
          const lyrId = `ud-frame-r${region.id}`;
          map.addSource(srcId, {
            type: 'image',
            url: frameImageUrl(region.id, fr.frameOffset ?? 'm10m', nowMs, d?.hiIds?.includes(region.id) ?? false),
            coordinates: region.coordinates,
          });
          map.addLayer(
            {
              id: lyrId,
              type: 'raster',
              source: srcId,
              paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 },
            },
            before,
          );
          layers.push(lyrId);
          sources.push(srcId);
        }
      }
    } else if (loop) {
      frames.forEach((fr, i) => {
        addRaster(`ud-radar-${i}`, `ud-radar-src-${i}`, radarTileUrl(fr.stamp));
      });
    } else if (radar.kind === 'national') {
      addRaster('ud-radar-single', 'ud-radar-src-single', nationalTileUrl(radar.product));
    } else {
      // Site mode (Wave 3B): EVERY product renders from OUR Level-2 engine
      // when the volume is ready. With 2+ ready archive frames we stack one
      // raster layer per volume (visibility-toggled by l2FrameActive) — the
      // real site loop; tiles are immutable per volume so playback never
      // refetches. 'none' mounts no source while a cold volume downloads
      // (202s would read as tile errors); 'iem' is the honest fallback when
      // the engine is unavailable (products without an IEM analog mount
      // nothing — the chip says why).
      const l2 = propsRef.current.l2Tiles;
      const tilt = propsRef.current.l2Tilt;
      const siteFrames = propsRef.current.l2Frames;
      if (l2 === 'l2') {
        if (siteFrames.length > 1 && siteById(radar.site)) {
          // T2 site loop: ONE MapLibre IMAGE source per frame — the server's
          // single 2048² web-mercator disc WebP (/api/l2/.../disc.webp?vol=)
          // over the max-range disc quad (src/lib/l2-disc.ts; derived here
          // from the same site lat/lon the server uses, zero sidecar
          // payload). Pan/zoom transforms the image client-side → ZERO
          // fetches during playback. Layer ids (`ud-radar-site-{i}`) and the
          // opacity/ghost cross-fade semantics are unchanged
          // (applyRadarVisibility); unlike tiles, a visible opacity-0 image
          // layer fetches NOTHING, so every frame stays mounted+visible.
          const quad = discQuadCoordinates(discQuad(siteById(radar.site)!.lat, siteById(radar.site)!.lon));
          siteFrames.forEach((fr, i) => {
            addDiscFrame(
              `ud-radar-site-${i}`,
              `ud-radar-site-src-${i}`,
              l2DiscUrl(radar.site, radar.product, tilt, fr.vol),
              quad,
            );
          });
        } else if (siteFrames.length > 1) {
          siteFrames.forEach((fr, i) => {
            addRaster(
              `ud-radar-site-${i}`,
              `ud-radar-site-src-${i}`,
              l2TileTemplate(radar.site, radar.product, tilt, fr.vol),
              false,
              { minzoom: L2_MIN_ZOOM, maxzoom: L2_MAX_ZOOM },
            );
          });
        } else {
          addRaster(
            'ud-radar-single',
            'ud-radar-src-single',
            l2TileTemplate(radar.site, radar.product, tilt),
            false,
            { minzoom: L2_MIN_ZOOM, maxzoom: L2_MAX_ZOOM },
          );
        }
      } else if (l2 === 'none') {
        // No raster source while the volume downloads — chip explains.
      } else {
        const fallback = siteTileUrl(radar.site, radar.product);
        if (fallback) addRaster('ud-radar-single', 'ud-radar-src-single', fallback);
      }
    }
    radarIdsRef.current = { layers, sources };
    // Slot i holds playlist frame i after a full rebuild (identity mapping);
    // non-loop modes have no slots (the single layer is handled separately).
    radarSlotsRef.current = loop ? frames.map((f) => f.stamp) : [];
    applyRadarVisibility(
      map,
      propsRef.current.layers,
      radar.kind === 'site'
        ? idxRef.current.site
        : effectiveRadarFrame(radar, idxRef.current.national, propsRef.current.loopEnabled, frames.length),
      radar,
      frames,
      modeVisibility(propsRef.current.mode).radar,
      radarSlotsRef.current,
      frameBufRef.current.enabled ? frameBufRef.current.front : null,
    );
    // framesFailed is folded into radarKey (listed for the linter).
  }, [ready, radarKey, framesFailed]);

  // Radar animation frame / toggle / opacity / mode gate.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const active =
      props.radar.kind === 'site'
        ? idxRef.current.site
        : effectiveRadarFrame(props.radar, idxRef.current.national, props.loopEnabled, props.frames.length);
    applyRadarVisibility(
      map,
      props.layers,
      active,
      props.radar,
      props.frames,
      modeVisibility(props.mode).radar,
      radarSlotsRef.current,
      frameBufRef.current.enabled ? frameBufRef.current.front : null,
    );
    // v14 Wave 6+8: frame advancement happens here — the active index (or
    // the content bucket) changed, so pump the buffer machine. pumpFrames is
    // sig-guarded: an opacity-slider tick (props.layers) or any unrelated
    // prop change produces the SAME content sig and costs zero refetches
    // (the old unconditional syncFrameImages refetched 15 images per tick).
    // No-op unless the frame engine is mounted and the playlist is marked.
    if (props.radar.kind === 'national' && frameEngineMounted(map)) {
      pumpFrames(map);
    }
    // radarKey covers props.radar (it serializes the full selection).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.layers, props.radarActive, props.loopEnabled, props.frames.length, radarKey, props.mode, props.l2FrameActive]);

  // ------------------------------------------------------- dblclick gating
  // SOUNDINGS mode owns the double-click gesture (station dot → full-window
  // sounding modal, v12 Wave 3C): suspend double-click zoom there.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (props.mode === 'soundings') map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }, [ready, props.mode]);

  // ------------------------------------------------------- model overlay
  // One MapLibre image source per frame (`ud-model-src-{i}`), URL = the
  // proxied WMS GetMap PNG; frame swap = visibility toggle on the matching
  // raster layer. Rebuilt only when the selection or run's frame list
  // changes (modelKey), never per-frame.
  const modelKey = props.model && props.modelFrames.length > 0
    ? `${serializeModel(props.model)}|${props.modelRunToken ?? ''}|${props.modelFrames.join(',')}`
    : '';
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const id of modelIdsRef.current.layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of modelIdsRef.current.sources) if (map.getSource(id)) map.removeSource(id);
    modelIdsRef.current = { layers: [], sources: [] };
    const sel = propsRef.current.model;
    const times = propsRef.current.modelFrames;
    if (!sel || times.length === 0) return;
    const layers: string[] = [];
    const sources: string[] = [];
    // Model overlay sits beneath the radar stack (both insert before the
    // first probabilistic contour layer).
    const before = map.getLayer(LYR.tornFill) ? LYR.tornFill : undefined;
    times.forEach((t, i) => {
      const srcId = `ud-model-src-${i}`;
      const lyrId = `ud-model-lyr-${i}`;
      try {
        map.addSource(srcId, {
          type: 'image',
          url: modelFrameUrl(sel, t, propsRef.current.modelRunToken),
          coordinates: MODEL_IMAGE_CORNERS,
        });
        map.addLayer(
          {
            id: lyrId,
            type: 'raster',
            source: srcId,
            layout: { visibility: 'none' },
            // v14 Wave 4: fade 0 — instant tile swap, no zoom blink.
            paint: { 'raster-opacity': propsRef.current.modelOpacity, 'raster-fade-duration': 0 },
          },
          before,
        );
        layers.push(lyrId);
        sources.push(srcId);
      } catch {
        /* a single bad frame must not break the overlay */
      }
    });
    modelIdsRef.current = { layers, sources };
    applyModelVisibility(map, idxRef.current.model, propsRef.current.modelOpacity, true);
  }, [ready, modelKey]);

  // Model frame / opacity.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    applyModelVisibility(map, idxRef.current.model, props.modelOpacity, modelKey.length > 0);
  }, [ready, props.modelIndex, props.modelOpacity, modelKey]);

  // ---------------------------------------------------------- OBS raster
  // One static "latest" raster for the active MRMS/echo-tops product (same
  // tiles/behavior they had as national radar products), plus an optional
  // composite-reflectivity backdrop pinned to the latest mosaic frame.
  // Sources are only rebuilt on product/backdrop change; the mode gate is a
  // paint-opacity toggle (never remove).
  const obsBackdropStamp = props.obsBackdrop ? (props.frames[props.frames.length - 1]?.stamp ?? '') : '';
  // obsTick re-keys the "latest" MRMS/EET source every 2 min (v14 Wave 8):
  // the URL carries no time token, so without the roll the tiles froze until
  // a product change. The rebuild rides the SW/proxy caches (cheap).
  const obsKey = `${props.obs}|${obsBackdropStamp}|${props.obsTick}`;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const id of obsIdsRef.current.layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of obsIdsRef.current.sources) if (map.getSource(id)) map.removeSource(id);
    const layers: string[] = [];
    const sources: string[] = [];
    const before = map.getLayer(LYR.tornFill) ? LYR.tornFill : undefined;
    const addRaster = (lyrId: string, srcId: string, tileUrl: string) => {
      map.addSource(srcId, { type: 'raster', tiles: [tileUrl], tileSize: 256 });
      map.addLayer(
        {
          id: lyrId,
          type: 'raster',
          source: srcId,
          // v14 Wave 4: raster-fade-duration 0 — no tile-arrival cross-fade
          // (the zoom/scrub "blink"); instant WeatherFront-style swap.
          paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 200 } },
        },
        before,
      );
      layers.push(lyrId);
      sources.push(srcId);
    };
    // Backdrop first so the MRMS product stacks above it.
    if (propsRef.current.obsBackdrop && obsBackdropStamp) {
      addRaster('ud-obs-backdrop', 'ud-obs-src-backdrop', radarTileUrl(obsBackdropStamp));
    }
    addRaster('ud-obs-single', 'ud-obs-src-single', nationalTileUrl(propsRef.current.obs));
    obsIdsRef.current = { layers, sources };
    applyObsVisibility(map, propsRef.current.layers.radarOpacity, propsRef.current.obsBackdrop, modeVisibility(propsRef.current.mode).obs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, obsKey]);

  // OBS opacity / backdrop / mode gate.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    applyObsVisibility(map, props.layers.radarOpacity, props.obsBackdrop, modeVisibility(props.mode).obs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, obsKey, props.layers.radarOpacity, props.obsBackdrop, props.mode]);

  // ----------------------------------------------------- SATELLITE rasters
  // One raster tile source per frame (`ud-sat-src-{i}`, pattern of
  // ud-radar-src-N), maxzoom 7 (geostationary ~2 km pixels). Frame swap =
  // visibility toggle — ABI imagery is opaque, so no opacity cross-fade.
  // Empty playlist (times API down) → a single latest-image source. GLM
  // lightning is a separate raster above the ABI layer at ~0.8 opacity.
  const satKey = `${props.satProduct}|${props.satFrames.map((f) => f.stamp).join(',')}`;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const id of satIdsRef.current.layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of satIdsRef.current.sources) if (map.getSource(id)) map.removeSource(id);
    const layers: string[] = [];
    const sources: string[] = [];
    const before = map.getLayer(LYR.tornFill) ? LYR.tornFill : undefined;
    const frames = propsRef.current.satFrames;
    const product = propsRef.current.satProduct;
    if (frames.length > 0) {
      frames.forEach((fr, i) => {
        const srcId = `ud-sat-src-${i}`;
        const lyrId = `ud-sat-${i}`;
        map.addSource(srcId, {
          type: 'raster',
          tiles: [satFrameTileUrl(product, fr.stamp)],
          tileSize: 256,
          maxzoom: SAT_MAX_ZOOM,
        });
        map.addLayer(
          { id: lyrId, type: 'raster', source: srcId, layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } },
          before,
        );
        layers.push(lyrId);
        sources.push(srcId);
      });
      satStampsRef.current = frames.map((f) => f.stamp);
    } else {
      // Times API failure fallback: single latest-image source + stale chip
      // (the owner surfaces the chip).
      map.addSource('ud-sat-src-latest', {
        type: 'raster',
        tiles: [satLatestTileUrl(product)],
        tileSize: 256,
        maxzoom: SAT_MAX_ZOOM,
      });
      map.addLayer(
        { id: 'ud-sat-latest', type: 'raster', source: 'ud-sat-src-latest', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } },
        before,
      );
      layers.push('ud-sat-latest');
      sources.push('ud-sat-src-latest');
      satStampsRef.current = ['latest'];
    }
    // GLM lightning overlay — separate raster above the ABI layer.
    map.addSource('ud-sat-glm-src', {
      type: 'raster',
      tiles: [glmTileUrl()],
      tileSize: 256,
      maxzoom: SAT_MAX_ZOOM,
    });
    map.addLayer(
      { id: 'ud-sat-glm', type: 'raster', source: 'ud-sat-glm-src', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.8 } },
      before,
    );
    layers.push('ud-sat-glm');
    sources.push('ud-sat-glm-src');
    satIdsRef.current = { layers, sources };
    applySatVisibility(map, idxRef.current.satellite, propsRef.current.satGlm, modeVisibility(propsRef.current.mode).satellite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, satKey]);

  // Satellite frame / GLM toggle / mode gate.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    applySatVisibility(map, idxRef.current.satellite, props.satGlm, modeVisibility(props.mode).satellite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.satActive, props.satGlm, props.mode, satKey]);

  // ------------------------------------------------------------- geojson data
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setSourceData(map, SRC.cat, props.data.catFc ?? EMPTY_FC);
    setSourceData(map, SRC.torn, props.data.tornFc ?? EMPTY_FC);
    setSourceData(map, SRC.hail, props.data.hailFc ?? EMPTY_FC);
    setSourceData(map, SRC.wind, props.data.windFc ?? EMPTY_FC);
    setSourceData(map, SRC.watches, props.data.watchesFc);
    setSourceData(map, SRC.warnings, props.data.warningsFc);
    setSourceData(map, SRC.mcd, props.data.mcdFc);
    setSourceData(map, SRC.sps, props.data.spsFc);
    setSourceData(map, SRC.ps, props.data.psFc ?? EMPTY_FC);
    setSourceData(map, SRC.lsr, props.data.lsrFc ?? EMPTY_FC);
  }, [ready, props.data]);

  // Selected-object amber highlight.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const fc: FeatureCollection = props.selectedGeometry
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: props.selectedGeometry }] }
      : EMPTY_FC;
    setSourceData(map, SRC.selected, fc);
  }, [ready, props.selectedGeometry]);

  // Home-location marker (saved location or geolocate pin).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const fc: FeatureCollection = props.home
      ? {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { name: props.home.name },
              geometry: { type: 'Point', coordinates: [props.home.lng, props.home.lat] },
            },
          ],
        }
      : EMPTY_FC;
    setSourceData(map, SRC.home, fc);
  }, [ready, props.home]);

  // NEXRAD coverage rings (RADAR mode toggle) — fetch the site network once
  // via the shared client bus (same payload the press-and-hold nearest-site
  // snap uses) and build the 230 km rings client-side.
  useEffect(() => {
    if (!ready || !props.coverageRings) return;
    let cancelled = false;
    void loadNexradNetwork().then((sites) => {
      if (cancelled || !mapRef.current) return;
      setSourceData(mapRef.current, SRC.coverage, buildCoverageRings(sites));
    });
    return () => {
      cancelled = true;
    };
  }, [ready, props.coverageRings]);

  // Selected radar site: amber marker + id label at the site, and fly to it
  // (zoom 6.5) whenever the selection changes in site mode.
  const lastSiteRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const radar = props.radar;
    const site = radar.kind === 'site' ? siteById(radar.site) : undefined;
    setSourceData(
      map,
      SRC.siteSel,
      site
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: { id4: site.id4, name: site.name }, geometry: { type: 'Point', coordinates: [site.lon, site.lat] } },
            ],
          }
        : EMPTY_FC,
    );
    if (site && lastSiteRef.current !== site.id4) {
      lastSiteRef.current = site.id4;
      // Selection feedback (Wave 2C): essential fly-to (≥z6) so picking a
      // site from the list / a ring / press-hold ALWAYS moves the map, even
      // under prefers-reduced-motion.
      map.flyTo({ center: [site.lon, site.lat], zoom: Math.max(6.5, map.getZoom()), essential: true, duration: 1200 });
    } else if (!site) {
      lastSiteRef.current = null;
    }
  }, [ready, props.radar]);

  // Layer visibility toggles (cross-fade via paint transitions set at add
  // time). The mode gates the feature families that belong to one mode:
  // LSR dots are OBS-only, site-picker dots RADAR-only, sounding stations
  // SOUNDINGS-only.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const mv = modeVisibility(props.mode);
    const vis = (on: boolean) => (on ? 'visible' : 'none');
    const set = (id: string, on: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(on));
    };
    set(LYR.catFill, props.layers.cat);
    set(LYR.catLine, props.layers.cat);
    set(LYR.tornFill, props.layers.torn);
    set(LYR.tornLine, props.layers.torn);
    set(LYR.hailFill, props.layers.hail);
    set(LYR.hailLine, props.layers.hail);
    set(LYR.windFill, props.layers.wind);
    set(LYR.windLine, props.layers.wind);
    set(LYR.watchFill, props.layers.watches);
    set(LYR.watchLine, props.layers.watches);
    set(LYR.watchLabel, props.layers.watches);
    set(LYR.mcdFill, props.layers.mcd);
    set(LYR.mcdLine, props.layers.mcd);
    set(LYR.mcdLabel, props.layers.mcd);
    set(LYR.spsFill, props.layers.sps);
    set(LYR.spsLine, props.layers.sps);
    set(LYR.warnFill, props.layers.warnings);
    set(LYR.warnLine, props.layers.warnings);
    set(LYR.warnZoneLine, props.layers.warnings);
    set(LYR.psFill, props.layers.probsevere);
    set(LYR.psLine, props.layers.probsevere);
    set(LYR.psPoints, props.layers.probsevere);
    set(LYR.psTrend, props.layers.probsevere);
    set(LYR.psLabels, props.layers.probsevere);
    set(LYR.lsrPoints, mv.lsr && props.layers.lsr);
    set(LYR.raobDots, mv.soundings);
    set(LYR.raobLabels, mv.soundings);
    set(LYR.siteDots, mv.siteDots);
    set(LYR.siteHoverDot, mv.siteDots);
    set(LYR.siteSelGlow, mv.siteDots);
    set(LYR.siteSelDot, mv.siteDots);
    set(LYR.siteSelLabel, mv.siteDots);
    set(LYR.coverageRing, mv.siteDots && props.coverageRings);
    set(LYR.coverageLabel, mv.siteDots && props.coverageRings);
  }, [ready, props.layers, props.mode, props.coverageRings]);

  // Dynamic per-layer attribution (spec C6): basemap credit comes from the
  // basemap source attribution automatically; this single compact line adds
  // credit only for data layers that are actually visible.
  useEffect(() => {
    const map = mapRef.current;
    const m = mlRef.current;
    if (!ready || !map || !m) return;
    const mv = modeVisibility(props.mode);
    const parts: string[] = [];
    if (props.layers.cat || props.layers.torn || props.layers.hail || props.layers.wind || props.layers.watches || props.layers.mcd) {
      parts.push('Outlooks/Watches/MCDs: SPC');
    }
    if (props.layers.warnings) parts.push('Alerts: NWS');
    if (props.layers.probsevere) parts.push('ProbSevere: NOAA/MRMS');
    if (mv.lsr && props.layers.lsr) parts.push('Reports: IEM');
    if (mv.radar && props.layers.radar) parts.push('Radar: NOAA NEXRAD via IEM');
    if (mv.obs) parts.push('Obs: NOAA MRMS via IEM');
    if (mv.satellite) parts.push('Imagery: SSEC/CIMSS, University of Wisconsin–Madison');
    if (props.model) parts.push('Models: NOAA via UCAR TDS');
    const text = parts.join(' · ');
    if (attributionRef.current?.text === text) return;
    if (attributionRef.current) {
      try {
        map.removeControl(attributionRef.current.ctrl);
      } catch {
        /* control already gone (map torn down) */
      }
      attributionRef.current = null;
    }
    const ctrl = new m.AttributionControl({ compact: true, customAttribution: text });
    map.addControl(ctrl, 'bottom-left');
    attributionRef.current = { ctrl, text };
  }, [ready, props.layers, props.model, props.mode]);

  // Basemap labels on/off (Display settings).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const layer of map.getStyle().layers) {
      if (layer.type === 'symbol' && !layer.id.startsWith('ud-')) {
        map.setLayoutProperty(layer.id, 'visibility', props.labelsVisible ? 'visible' : 'none');
      }
    }
    // The CARTO labels now ride a top-most RASTER layer (symbol toggle above
    // can't reach it) — gate it on the same Display setting.
    if (map.getLayer(BASELABELS_ID)) {
      map.setLayoutProperty(BASELABELS_ID, 'visibility', props.labelsVisible ? 'visible' : 'none');
    }
  }, [ready, props.labelsVisible]);

  // ProbSevere default filter (__show: drop sub-10% objects) + reduced-clutter
  // mode: hide sub-severe ProbSevere objects at low zoom.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const base: unknown[] = ['==', ['get', '__show'], true];
    const clutter: unknown[] | null = props.reducedClutter
      ? ['any', ['>=', ['zoom'], 7], ['>=', ['coalesce', ['get', '__pt'], 0], 40]]
      : null;
    const apply = (id: string, geom: string | null) => {
      if (!map.getLayer(id)) return;
      const parts: unknown[] = [base];
      if (geom) parts.push(['==', ['geometry-type'], geom]);
      if (clutter) parts.push(clutter);
      map.setFilter(id, (parts.length === 1 ? parts[0] : ['all', ...parts]) as never);
    };
    apply(LYR.psFill, 'Polygon');
    apply(LYR.psLine, 'Polygon');
    apply(LYR.psPoints, 'Point');
    apply(LYR.psTrend, 'Point');
    apply(LYR.psLabels, null);
  }, [ready, props.reducedClutter]);

  // Fit-bounds requests (alert bar "View", drawer "Zoom to polygon").
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !props.fit) return;
    const [w, s, e, n] = props.fit.bounds;
    map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      { padding: props.fit.padding ?? 64, maxZoom: 9, duration: 1200 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.fit?.nonce]);

  // Auto-hide the coordinate readout.
  useEffect(() => {
    if (!readout) return;
    const id = window.setTimeout(() => setReadout(null), 5000);
    return () => window.clearTimeout(id);
  }, [readout]);

  const copyReadout = () => {
    if (!readout) return;
    const text = `${readout.lngLat.lat.toFixed(4)}, ${readout.lngLat.lng.toFixed(4)}`;
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard unavailable */
    }
    setReadout({ ...readout, copied: true });
  };

  return (
    <div className="absolute inset-0">
      <div
        ref={containerRef}
        className="transition-opacity ease-out-expo"
        // position/inset must be inline: maplibre adds its own class with
        // `position: relative`, which would silently neutralize Tailwind's
        // absolute+inset-0 and collapse the container to zero height.
        style={{ position: 'absolute', inset: 0, opacity: loaded ? 1 : 0, background: 'var(--bg-0)', transitionDuration: '400ms' }}
        role="application"
        aria-label="Severe weather map"
      />
      {/* dBZ ramp docked right — only while the national mosaic is actually
        * on screen (RADAR mode, national source, radar toggle on). */}
      {props.mode === 'radar' && props.radar.kind === 'national' && props.layers.radar && (
        <RadarColorbar product={props.radar.product} />
      )}
      {basemapDown && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-line bg-ground-2/90 px-3 py-1.5 font-mono text-[11px] text-ink-2 shadow-drawer backdrop-blur-sm"
        >
          Basemap tiles unavailable — radar, outlooks & warnings still live
        </div>
      )}
      {pressIndicator && (
        <div
          className="pointer-events-none absolute z-20"
          style={{ left: pressIndicator.x - 18, top: pressIndicator.y - 18 }}
          aria-hidden
        >
          <svg width="36" height="36" viewBox="0 0 36 36">
            <circle
              cx="18"
              cy="18"
              r="15"
              fill="rgba(10,16,29,0.5)"
              stroke="rgba(107,122,144,0.4)"
              strokeWidth="2.5"
            />
            <circle
              cx="18"
              cy="18"
              r="15"
              fill="none"
              stroke="#F2A93B"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={PRESS_RING_CIRC}
              strokeDashoffset={PRESS_RING_CIRC * (1 - pressIndicator.progress)}
              transform="rotate(-90 18 18)"
            />
          </svg>
        </div>
      )}
      {readout && (
        <button
          type="button"
          onClick={copyReadout}
          className="absolute z-10 cursor-pointer rounded-chip border border-line bg-ground-2 px-2.5 py-1.5 font-mono text-[12px] text-ink-1 shadow-drawer"
          style={{
            left: Math.min(Math.max(readout.x - 60, 8), Math.max(8, (containerRef.current?.clientWidth ?? 400) - 170)),
            top: Math.max(readout.y - 44, 8),
          }}
          title="Copy coordinates"
        >
          {readout.copied
            ? 'Copied'
            : `${readout.lngLat.lat.toFixed(4)}, ${readout.lngLat.lng.toFixed(4)}`}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ T3 memo gate
// The transport fields flow through REFS (transportCmd/transportTick), so a
// per-frame transport tick in the owner changes NO prop the map cares about.
// The comparator ignores exactly those two ref-channel props and Object.is-
// compares EVERY other key — any real prop change (layers, mode, frames
// identity, fit, selection, callbacks, ticks, …) still re-renders.
export const LIVEMAP_TRANSPORT_REF_PROPS = ['transportCmd', 'transportTick'] as const;

export function liveMapPropsEqual(prev: LiveMapProps, next: LiveMapProps): boolean {
  const a = prev as unknown as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  for (const key of Object.keys(a)) {
    if ((LIVEMAP_TRANSPORT_REF_PROPS as readonly string[]).includes(key)) continue;
    if (!Object.is(a[key], b[key])) return false;
  }
  for (const key of Object.keys(b)) {
    if ((LIVEMAP_TRANSPORT_REF_PROPS as readonly string[]).includes(key)) continue;
    if (!(key in a)) return false;
  }
  return true;
}

const LiveMapMemo = memo(LiveMap, liveMapPropsEqual);
export default LiveMapMemo;

// ------------------------------------------------------------ map helpers

function setSourceData(map: MLMap, id: string, data: FeatureCollection) {
  const src = map.getSource(id) as { setData?: (d: FeatureCollection) => void } | undefined;
  src?.setData?.(data);
}

/** When the loop is disabled the national loop pins to its latest frame. */
function effectiveRadarFrame(radar: RadarSource, active: number, loopEnabled: boolean, natFrameCount: number): number {
  if (loopEnabled || radar.kind === 'site') return active;
  return Math.max(0, natFrameCount - 1);
}

/** Playlist index → layer id, honoring the roll-forward slot mapping: after
 * an in-place roll, source slot i no longer necessarily holds playlist frame
 * i (loop-roll.ts keeps stamps pinned to their existing sources). */
/** Frame engine (v14 Wave 6 + Wave 8 A/B): what the 15-region image sets
 * should be showing right now — the active playlist frame plus the content
 * sig of its image set (offset × 5-min content bucket × hi-DPI viewport
 * regions). The sig is the sync guard: MapLibre's ImageSource.updateImage
 * ALWAYS refetches, so re-syncs are gated on this identity changing.
 * v14 Wave 7 hi-DPI: at zoom ≥ FRAME_HI_ZOOM the viewport's regions mount
 * 2048 px frames (2× linear detail); off-viewport regions keep the std
 * 1024 px ones (GPU stays bounded). Null when the playlist isn't
 * frame-engine-marked. */
function desiredFrameContent(
  map: MLMap,
  frames: readonly RadarFrame[],
  active: number,
  nowMs: number,
  /** Regions in hi-DPI failure cooldown (a 2048 px render recently failed —
   * serve them std for a while rather than re-paying 35 s timeouts). */
  hiExclude?: ReadonlySet<number>,
): { fr: RadarFrame; sig: string; hiIds: number[] | null } | null {
  const fr = frames[active];
  if (!fr?.frameOffset) return null;
  let hiIds: number[] | null = null;
  if (map.getZoom() >= FRAME_HI_ZOOM) {
    const b = map.getBounds();
    let ids = regionIdsInBounds(b.getWest(), b.getSouth(), b.getEast(), b.getNorth());
    if (hiExclude && hiExclude.size > 0) ids = ids.filter((id) => !hiExclude.has(id));
    hiIds = ids.length > 0 ? ids : null;
  }
  return { fr, sig: frameContentSig(fr.frameOffset, nowMs, hiIds), hiIds };
}

/** True when any frame-engine sources are mounted (A/B or single-buffer). */
function frameEngineMounted(map: MLMap): boolean {
  return Boolean(map.getSource('ud-frame-src-r0') || map.getSource('ud-frame-src-r0-a'));
}

/** Device capabilities for the A/B frame engine (jsdom-safe). */
function frameDeviceCaps(): { deviceMemory: number | null; coarsePointer: boolean } {
  if (typeof navigator === 'undefined') return { deviceMemory: null, coarsePointer: false };
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null;
  const coarsePointer = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)').matches : false;
  return { deviceMemory, coarsePointer };
}

function radarLayerIdFor(playlistIndex: number, frames: readonly RadarFrame[], slots: readonly string[]): string {
  const fr = frames[playlistIndex];
  if (fr && slots.length === frames.length) {
    const slot = slots.indexOf(fr.stamp);
    if (slot >= 0) return `ud-radar-${slot}`;
  }
  return `ud-radar-${playlistIndex}`;
}

/**
 * Radar frame/toggle/opacity for the radar modes:
 *  - national n0q loop: opacity cross-fade over `ud-radar-{i}` layers
 *  - national static / site latest-scan: single layer, full opacity
 * `enabled` = the RADAR mode gate (other modes force opacity 0, never remove).
 */
/** Frame-loop crossfade duration (v15): the incoming buffer fades in over
 * this while the outgoing buffer fades out — a RadarScope-style morph
 * instead of the old pop/flicker (the outgoing set used to get
 * visibility:none the instant the new one appeared). */
const FRAME_XFADE_MS = 300;

interface FrameXfadeState {
  lastFront: 'a' | 'b' | null;
  /** Buffer currently fading out (still visible until fadeUntil). */
  fadeBuf: 'a' | 'b' | null;
  fadeUntil: number;
  hideTimer: ReturnType<typeof setTimeout> | null;
}
const frameXfadeStates = new WeakMap<MLMap, FrameXfadeState>();
function frameXfadeState(map: MLMap): FrameXfadeState {
  let st = frameXfadeStates.get(map);
  if (!st) {
    st = { lastFront: null, fadeBuf: null, fadeUntil: 0, hideTimer: null };
    frameXfadeStates.set(map, st);
  }
  return st;
}

function applyRadarVisibility(
  map: MLMap,
  layers: LiveLayers,
  active: number,
  radar: RadarSource,
  frames: readonly RadarFrame[],
  enabled: boolean,
  slots: readonly string[] = [],
  /** A/B frame engine (v14 Wave 8): which buffer set is on screen. The back
   * set stays visibility:none while it loads the next frame — the frame
   * SWAP is pumpFrames flipping `frameFront`, not a refetch. null = the
   * single-buffer set (one opacity across all 15 region layers). */
  frameFront: 'a' | 'b' | null = null,
) {
  // v14 Wave 6 frame engine. Mounted-layer check (not playlist shape) so
  // the tile fallback with the same playlist still takes the loop branch.
  if (map.getLayer('ud-frame-r0') || map.getLayer('ud-frame-r0-a')) {
    const opacity = enabled && layers.radar ? layers.radarOpacity : 0;
    if (frameFront) {
      // v15 crossfade: a real buffer SWAP fades the outgoing set out while
      // the incoming set fades in (opacity transitions on the layers) — the
      // old frame never vanishes before the new one is on screen. Same-front
      // calls (opacity slider / loop-tick prop churn) leave a fade in flight
      // untouched; with no fade pending they hard-hide the back as before.
      const st = frameXfadeState(map);
      const backBuf = frameFront === 'a' ? 'b' : 'a';
      const swapped = st.lastFront !== null && st.lastFront !== frameFront;
      if (swapped) {
        st.fadeBuf = backBuf;
        st.fadeUntil = Date.now() + FRAME_XFADE_MS;
        if (!st.hideTimer) {
          st.hideTimer = setTimeout(() => {
            st.hideTimer = null;
            const fb = st.fadeBuf;
            st.fadeBuf = null;
            if (!fb || st.lastFront === fb) return; // promoted again mid-fade
            for (const layer of map.getStyle().layers) {
              if (layer.id.startsWith('ud-frame-r') && layer.id.endsWith(`-${fb}`)) {
                map.setLayoutProperty(layer.id, 'visibility', 'none');
              }
            }
          }, FRAME_XFADE_MS + 120);
        }
      }
      st.lastFront = frameFront;
      const fadeInFlight = st.fadeBuf === backBuf && Date.now() < st.fadeUntil;
      for (const layer of map.getStyle().layers) {
        if (!layer.id.startsWith('ud-frame-r')) continue;
        const isFront = layer.id.endsWith(`-${frameFront}`);
        if (isFront) {
          map.setLayoutProperty(layer.id, 'visibility', 'visible');
          map.setPaintProperty(layer.id, 'raster-opacity', opacity);
        } else {
          map.setPaintProperty(layer.id, 'raster-opacity', 0);
          if (!fadeInFlight) map.setLayoutProperty(layer.id, 'visibility', 'none');
        }
      }
      return;
    }
    for (const layer of map.getStyle().layers) {
      if (!layer.id.startsWith('ud-frame-r')) continue;
      map.setPaintProperty(layer.id, 'raster-opacity', opacity);
    }
    return;
  }
  if (radar.kind === 'site' || radar.product !== 'n0q') {
    if (map.getLayer('ud-radar-single')) {
      map.setPaintProperty('ud-radar-single', 'raster-opacity', enabled && layers.radar ? layers.radarOpacity : 0);
    }
    // Wave 3B site loop: stacked per-volume L2 frame layers — active frame
    // at panel opacity, previous frame ghosted for the cross-fade.
    for (const layer of map.getStyle().layers) {
      if (!layer.id.startsWith('ud-radar-site-')) continue;
      const i = Number(layer.id.slice('ud-radar-site-'.length));
      if (Number.isNaN(i)) continue;
      let opacity = 0;
      if (enabled && layers.radar) {
        if (i === active) opacity = layers.radarOpacity;
        else if (i === active - 1) opacity = layers.radarOpacity * 0.35;
      }
      map.setPaintProperty(layer.id, 'raster-opacity', opacity);
    }
    return;
  }
  const count = frames.length;
  const prev = count > 0 ? (active - 1 + count) % count : -1;
  const next = count > 0 ? (active + 1) % count : -1;
  for (let i = 0; i < count; i++) {
    const id = radarLayerIdFor(i, frames, slots);
    if (!map.getLayer(id)) continue;
    let opacity = 0;
    if (enabled && layers.radar) {
      if (i === active) opacity = layers.radarOpacity;
      else if (i === prev) opacity = layers.radarOpacity * 0.35; // frame cross-fade
    }
    // v14 Wave 8: visibility:none outside active±1. The 3H/6H tile loops
    // keep 18–24 raster layers mounted; at visibility:visible + opacity 0
    // MapLibre still FETCHED tiles for every frame on every pan/zoom (dozens
    // of wasted requests per gesture). Only the shown frame, its cross-fade
    // ghost, and the next frame (prefetch) stay visible.
    const near = enabled && layers.radar && (i === active || i === prev || i === next);
    map.setLayoutProperty(id, 'visibility', near ? 'visible' : 'none');
    map.setPaintProperty(id, 'raster-opacity', opacity);
  }
}

/** OBS mode: MRMS/echo-tops product at the panel opacity; the optional
 * composite-reflectivity backdrop sits beneath at a fixed 0.5. */
function applyObsVisibility(map: MLMap, opacity: number, backdrop: boolean, enabled: boolean) {
  if (map.getLayer('ud-obs-single')) {
    map.setPaintProperty('ud-obs-single', 'raster-opacity', enabled ? opacity : 0);
  }
  if (map.getLayer('ud-obs-backdrop')) {
    map.setPaintProperty('ud-obs-backdrop', 'raster-opacity', enabled && backdrop ? 0.5 : 0);
  }
}

/** SATELLITE mode: active frame visible, all other frames/GLM visibility:none
 * (opaque imagery — no cross-fade). `latest` covers the no-playlist fallback. */
function applySatVisibility(map: MLMap, active: number, glm: boolean, enabled: boolean) {
  for (const layer of map.getStyle().layers) {
    if (layer.id.startsWith('ud-sat-') && layer.id !== 'ud-sat-glm' && layer.id !== 'ud-sat-latest') {
      const i = Number(layer.id.slice('ud-sat-'.length));
      if (Number.isNaN(i)) continue;
      map.setLayoutProperty(layer.id, 'visibility', enabled && i === active ? 'visible' : 'none');
    }
  }
  if (map.getLayer('ud-sat-latest')) {
    map.setLayoutProperty('ud-sat-latest', 'visibility', enabled ? 'visible' : 'none');
  }
  if (map.getLayer('ud-sat-glm')) {
    map.setLayoutProperty('ud-sat-glm', 'visibility', enabled && glm ? 'visible' : 'none');
  }
}

/** Model frame swap = visibility toggle on `ud-model-lyr-{i}`; opacity is
 * shared across all frame layers so slider changes apply instantly. */
function applyModelVisibility(map: MLMap, active: number, opacity: number, enabled: boolean) {
  for (const layer of map.getStyle().layers) {
    if (!layer.id.startsWith('ud-model-lyr-')) continue;
    const i = Number(layer.id.slice('ud-model-lyr-'.length));
    map.setLayoutProperty(layer.id, 'visibility', enabled && i === active ? 'visible' : 'none');
    map.setPaintProperty(layer.id, 'raster-opacity', opacity);
  }
}

/** Best-effort raster basemap, inserted beneath the data stack (re-added in
 * place on a dark⇆satellite switch). Any failure here is survivable: the flat
 * dark ground remains and every data overlay still renders. */
function addBasemap(map: MLMap, kind: BasemapId) {
  try {
    if (map.getLayer(BASEMAP_ID)) map.removeLayer(BASEMAP_ID);
    if (map.getSource(BASEMAP_ID)) map.removeSource(BASEMAP_ID);
    const spec = BASEMAPS[kind];
    map.addSource(BASEMAP_ID, {
      type: 'raster',
      tiles: [spec.tiles],
      tileSize: 256,
      maxzoom: spec.maxzoom,
      attribution: spec.attribution,
    });
    map.addLayer(
      {
        id: BASEMAP_ID,
        type: 'raster',
        source: BASEMAP_ID,
        paint: { 'raster-opacity': spec.opacity, 'raster-fade-duration': 0 },
      },
      map.getLayer(LYR.catFill) ? LYR.catFill : undefined, // below the data stack
    );
  } catch {
    /* basemap is strictly optional */
  }
}

/** All style/source/layer setup, run once on 'load'. */
function setupStyle(m: MaplibreModule, map: MLMap) {
  void m;
  // Desaturate the CARTO dark-matter basemap into Updraft's ground (live.md §1).
  try {
    for (const layer of map.getStyle().layers) {
      if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', '#0A101D');
      } else if (layer.type === 'fill' && /water/i.test(layer.id)) {
        map.setPaintProperty(layer.id, 'fill-color', '#070C16');
      } else if (layer.type === 'symbol') {
        try {
          map.setPaintProperty(layer.id, 'text-color', 'rgba(107,122,144,0.8)');
        } catch {
          /* icon-only layers */
        }
      }
    }
  } catch {
    /* basemap overrides are best-effort */
  }

  const beforeId = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;

  // SPC outlooks — categorical ramp from design.md §2, upstream stroke/fill as
  // fallback for probabilistic overlays (api-contract.md).
  map.addSource(SRC.cat, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.catFill,
      type: 'fill',
      source: SRC.cat,
      paint: {
        'fill-color': catColorExpr() as never,
        // WeatherFront-style outline-dominant outlooks: the fill is barely
        // there so it never tints the radar above it; the crisp full-opacity
        // outline carries the category.
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.05, 6, 0.04, 9, 0.03] as never,
        'fill-opacity-transition': { duration: 200 },
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.catLine,
      type: 'line',
      source: SRC.cat,
      paint: { 'line-color': catColorExpr() as never, 'line-width': 2, 'line-opacity-transition': { duration: 200 } },
    },
    beforeId,
  );

  const probLayers: Array<[keyof typeof SRC & SpcProbKind, string, string, string]> = [
    ['torn', LYR.tornFill, LYR.tornLine, THREAT.tornado],
    ['hail', LYR.hailFill, LYR.hailLine, THREAT.hail],
    ['wind', LYR.windFill, LYR.windLine, THREAT.wind],
  ];
  for (const [srcKey, fillId, lineId, fallback] of probLayers) {
    map.addSource(SRC[srcKey], { type: 'geojson', data: EMPTY_FC });
    map.addLayer(
      {
        id: fillId,
        type: 'fill',
        source: SRC[srcKey],
        layout: { visibility: 'none' },
        // Exact official SPC hues by the feature's DN (probability %).
        // Outline-dominant: fill stays ≤0.06 so the radar above reads clean.
        paint: {
          'fill-color': probColorExpr(srcKey, fallback) as never,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.06, 6, 0.05, 9, 0.04] as never,
        },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: lineId,
        type: 'line',
        source: SRC[srcKey],
        layout: { visibility: 'none' },
        // Same hue as the fill (the upstream stroke is dark by design — a
        // print product — and unreadable on the dark basemap).
        paint: {
          'line-color': probColorExpr(srcKey, fallback) as never,
          'line-width': 2,
        },
      },
      beforeId,
    );
  }

  // SPC Mesoscale Discussions — barely-there amber fill + 2px dashed amber
  // outline + centered MD-number label. Empty FC is the normal state.
  map.addSource(SRC.mcd, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.mcdFill,
      type: 'fill',
      source: SRC.mcd,
      paint: { 'fill-color': THREAT.accent, 'fill-opacity': 0.07, 'fill-opacity-transition': { duration: 200 } },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.mcdLine,
      type: 'line',
      source: SRC.mcd,
      paint: { 'line-color': THREAT.accent, 'line-width': 2, 'line-dasharray': [2, 1.5] },
    },
    beforeId,
  );
  try {
    map.addLayer(
      {
        id: LYR.mcdLabel,
        type: 'symbol',
        source: SRC.mcd,
        layout: {
          'text-field': ['coalesce', ['get', '__label'], 'MCD'] as never,
          'text-size': 11,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': THREAT.accent,
          'text-halo-color': '#0A101D',
          'text-halo-width': 1.75,
        },
      },
      beforeId,
    );
  } catch {
    /* glyph/font issues must not break the map */
  }

  // Special Weather Statements (IEM sps.geojson, v14 Wave 7) — barely-there
  // tan fill + full-opacity dashed outline. SPS read as "below watch, above
  // outlook" products; the muted tan keeps them visible without competing
  // with warning reds.
  map.addSource(SRC.sps, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.spsFill,
      type: 'fill',
      source: SRC.sps,
      paint: { 'fill-color': '#D8C89A', 'fill-opacity': 0.05, 'fill-opacity-transition': { duration: 200 } },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.spsLine,
      type: 'line',
      source: SRC.sps,
      paint: { 'line-color': '#D8C89A', 'line-width': 1.75, 'line-dasharray': [3, 2] },
    },
    beforeId,
  );

  // Watches — SPC's own product colors (verified from a live WW0538_SAW.kmz):
  // Tornado #FF0000 / Severe #0000FF, crisp ~2px outline, barely-there fill
  // (SPC's product uses a flat 31% alpha — far too heavy over our radar).
  // Stacked above MCD/SPS, directly beneath the radar stack.
  map.addSource(SRC.watches, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.watchFill,
      type: 'fill',
      source: SRC.watches,
      paint: {
        'fill-color': watchColorExpr() as never,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.05, 9, 0.04] as never,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.watchLine,
      type: 'line',
      source: SRC.watches,
      paint: { 'line-color': watchColorExpr() as never, 'line-width': 2 },
    },
    beforeId,
  );
  // WW-number label, same hue as the outline (MCD label pattern).
  try {
    map.addLayer(
      {
        id: LYR.watchLabel,
        type: 'symbol',
        source: SRC.watches,
        filter: ['has', 'wwnum'] as never,
        layout: {
          'text-field': ['concat', 'WW ', ['to-string', ['get', 'wwnum']]] as never,
          'text-size': 11,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': watchColorExpr() as never,
          'text-halo-color': '#0A101D',
          'text-halo-width': 1.75,
        },
      },
      beforeId,
    );
  } catch {
    /* glyph/font issues must not break the map */
  }

  // NWS warning polygons — event-colored light tint + bright stroke (live.md
  // §2 #4). Outline-dominant: ≤12% fill so the radar beneath keeps its pop
  // (dasharray is not data-driven, so zone-joined polygons get their own
  // dashed line layer at 8% fill via the data-driven opacity below).
  map.addSource(SRC.warnings, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.warnFill,
      type: 'fill',
      source: SRC.warnings,
      paint: {
        'fill-color': warningColorExpr() as never,
        'fill-opacity': ['case', ['==', ['get', 'zoneJoined'], true], 0.08, 0.12] as never,
        'fill-opacity-transition': { duration: 200 },
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.warnLine,
      type: 'line',
      source: SRC.warnings,
      filter: ['!=', ['get', 'zoneJoined'], true] as never,
      paint: { 'line-color': warningColorExpr() as never, 'line-width': 2 },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.warnZoneLine,
      type: 'line',
      source: SRC.warnings,
      filter: ['==', ['get', 'zoneJoined'], true] as never,
      paint: { 'line-color': warningColorExpr() as never, 'line-width': 2, 'line-dasharray': [2, 1.5] },
    },
    beforeId,
  );

  // ProbSevere storm objects — fill opacity and color both ramp with
  // probability (__p), so weak objects nearly vanish instead of reading as
  // "weird little blobs". Sub-10% objects are filtered out by default
  // (__show, applied by the reduced-clutter effect which owns ps filters).
  map.addSource(SRC.ps, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.psFill,
      type: 'fill',
      source: SRC.ps,
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', '__show'], true]] as never,
      paint: {
        'fill-color': psRampExpr() as never,
        'fill-opacity': psFillOpacityExpr() as never,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.psLine,
      type: 'line',
      source: SRC.ps,
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', '__show'], true]] as never,
      paint: { 'line-color': psRampExpr() as never, 'line-width': 1.5 },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.psPoints,
      type: 'circle',
      source: SRC.ps,
      filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', '__show'], true]] as never,
      paint: {
        'circle-radius': 4.5,
        'circle-color': psRampExpr() as never,
        'circle-stroke-color': '#E8EDF5',
        'circle-stroke-width': 2,
        'circle-stroke-opacity': 0.85,
      },
    },
    beforeId,
  );
  // Trend glyph (spec B4): ▲/▼ above the marker when ProbTor moved ≥2 pts
  // scan-to-scan; empty text-field otherwise so the symbol drops out.
  try {
    map.addLayer(
      {
        id: LYR.psTrend,
        type: 'symbol',
        source: SRC.ps,
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', '__show'], true]] as never,
        layout: {
          'text-field': ['coalesce', ['get', '__trendGlyph'], ''] as never,
          'text-size': 10,
          'text-anchor': 'bottom',
          'text-offset': [0, -0.35],
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': ['coalesce', ['get', '__color'], THREAT.muted] as never,
          'text-halo-color': '#0A101D',
          'text-halo-width': 1.5,
        },
      },
      beforeId,
    );
  } catch {
    /* glyph/font issues must not break the map */
  }
  try {
    map.addLayer(
      {
        id: LYR.psLabels,
        type: 'symbol',
        source: SRC.ps,
        minzoom: 5,
        filter: ['==', ['get', '__show'], true] as never,
        layout: {
          'text-field': ['concat', ['to-string', ['round', ['coalesce', ['get', '__p'], 0]]], '%'] as never,
          'text-size': 11,
          'text-allow-overlap': false,
          'text-offset': [0, 0.9],
        },
        paint: {
          'text-color': psRampExpr() as never,
          'text-halo-color': '#0A101D',
          'text-halo-width': 2,
        },
      },
      beforeId,
    );
  } catch {
    /* glyph/font issues must not break the map */
  }

  // IEM Local Storm Reports — dots colored by report type with a white
  // stroke so they read over both radar and satellite basemaps. Default OFF
  // (the REPORTS toggle owns visibility).
  map.addSource(SRC.lsr, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.lsrPoints,
      type: 'circle',
      source: SRC.lsr,
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 3, 8, 5] as never,
        'circle-color': lsrColorExpr() as never,
        'circle-opacity': 0.9,
        'circle-stroke-color': '#E8EDF5',
        'circle-stroke-width': 1.5,
        'circle-stroke-opacity': 0.85,
      },
    },
    beforeId,
  );

  // Upper-air sounding stations (SOUNDINGS mode) — amber dots + id labels;
  // clicking one opens its latest observed sounding. Station list = the
  // validated RAOB registry from the v10.5 sounding redesign. A model
  // point-sounding source can slot in later as a second source feeding the
  // same click → drawer path.
  map.addSource(SRC.raob, {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: RAOB_STATIONS.map((s) => ({
        type: 'Feature' as const,
        properties: { id: s.id, name: s.name, state: s.state },
        geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
      })),
    },
  });
  map.addLayer({
    id: LYR.raobDots,
    type: 'circle',
    source: SRC.raob,
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 3.5, 8, 5.5] as never,
      'circle-color': '#38BDF8',
      'circle-opacity': 0.9,
      'circle-stroke-color': '#0A101D',
      'circle-stroke-width': 1.5,
    },
  });
  try {
    map.addLayer({
      id: LYR.raobLabels,
      type: 'symbol',
      source: SRC.raob,
      minzoom: 4.5,
      layout: {
        visibility: 'none',
        'text-field': ['get', 'id'] as never,
        'text-size': 10.5,
        'text-anchor': 'top',
        'text-offset': [0, 0.7],
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': '#38BDF8',
        'text-halo-color': '#0A101D',
        'text-halo-width': 1.5,
      },
    });
  } catch {
    /* glyph/font issues must not break the map */
  }

  // NEXRAD site coverage rings (RADAR mode, "Site coverage rings" toggle) —
  // 230 km range rings at 25% amber, generated client-side (64-vertex) from
  // the shared nexrad-net fetch-bus payload, + site id labels at zoom ≥5.
  // Clicking a ring selects that site (same flow as the site dots).
  map.addSource(SRC.coverage, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: LYR.coverageRing,
    type: 'line',
    source: SRC.coverage,
    layout: { visibility: 'none' },
    paint: { 'line-color': THREAT.accent, 'line-opacity': 0.25, 'line-width': 1.25 },
  });
  try {
    map.addLayer({
      id: LYR.coverageLabel,
      type: 'symbol',
      source: SRC.coverage,
      minzoom: 5,
      layout: {
        visibility: 'none',
        'text-field': ['get', 'id4'] as never,
        'text-size': 10,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': THREAT.accent,
        'text-opacity': 0.7,
        'text-halo-color': '#0A101D',
        'text-halo-width': 1.5,
      },
    });
  } catch {
    /* glyph/font issues must not break the map */
  }

  // WSR-88D site dots — small dim dots (minzoom 4.5) that brighten on hover;
  // clicking one switches the radar layer to that site.
  map.addSource(SRC.sites, {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: NEXRAD_SITES.map((s) => ({
        type: 'Feature' as const,
        properties: { id4: s.id4, name: s.name, state: s.state },
        geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
      })),
    },
  });
  map.addLayer({
    id: LYR.siteDots,
    type: 'circle',
    source: SRC.sites,
    minzoom: 4.5,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4.5, 1.8, 8, 3] as never,
      'circle-color': '#6B7A90',
      'circle-opacity': 0.6,
      'circle-stroke-color': '#0A101D',
      'circle-stroke-width': 1,
    },
  });
  map.addSource(SRC.siteHover, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: LYR.siteHoverDot,
    type: 'circle',
    source: SRC.siteHover,
    minzoom: 4.5,
    paint: {
      'circle-radius': 5.5,
      'circle-color': THREAT.accent,
      'circle-opacity': 0.35,
      'circle-stroke-color': THREAT.accent,
      'circle-stroke-width': 1.5,
    },
  });

  // Selected radar site — amber dot + halo label with the site id.
  map.addSource(SRC.siteSel, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: LYR.siteSelGlow,
    type: 'circle',
    source: SRC.siteSel,
    paint: { 'circle-radius': 18, 'circle-color': THREAT.accent, 'circle-opacity': 0.18, 'circle-blur': 0.6 },
  });
  map.addLayer({
    id: LYR.siteSelDot,
    type: 'circle',
    source: SRC.siteSel,
    paint: {
      'circle-radius': 5,
      'circle-color': THREAT.accent,
      'circle-stroke-color': '#0A101D',
      'circle-stroke-width': 1.5,
    },
  });
  try {
    map.addLayer({
      id: LYR.siteSelLabel,
      type: 'symbol',
      source: SRC.siteSel,
      layout: {
        'text-field': ['get', 'id4'] as never,
        'text-size': 12,
        'text-anchor': 'bottom',
        'text-offset': [0, -0.9],
        'text-allow-overlap': true,
      },
      paint: {
        'text-color': THREAT.accent,
        'text-halo-color': '#0A101D',
        'text-halo-width': 2,
      },
    });
  } catch {
    /* glyph/font issues must not break the map */
  }

  // Selected-object amber highlight outline (live.md §5).
  map.addSource(SRC.selected, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: LYR.selectedLine,
    type: 'line',
    source: SRC.selected,
    paint: { 'line-color': THREAT.accent, 'line-width': 2.5 },
  });

  // Home-location marker (live.md §7.8) — amber dot + ring + soft glow so it
  // stays visible over radar; small place-name label beneath the dot.
  map.addSource(SRC.home, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: LYR.homeGlow,
    type: 'circle',
    source: SRC.home,
    paint: { 'circle-radius': 16, 'circle-color': THREAT.accent, 'circle-opacity': 0.16, 'circle-blur': 0.6 },
  });
  map.addLayer({
    id: LYR.homeRing,
    type: 'circle',
    source: SRC.home,
    paint: {
      'circle-radius': 8.5,
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': THREAT.accent,
      'circle-stroke-width': 1.5,
      'circle-stroke-opacity': 0.65,
    },
  });
  map.addLayer({
    id: LYR.homeDot,
    type: 'circle',
    source: SRC.home,
    paint: {
      'circle-radius': 4.5,
      'circle-color': THREAT.accent,
      'circle-stroke-color': '#0A101D',
      'circle-stroke-width': 1.5,
    },
  });
  try {
    map.addLayer({
      id: LYR.homeLabel,
      type: 'symbol',
      source: SRC.home,
      layout: {
        'text-field': ['get', 'name'] as never,
        'text-size': 11,
        'text-anchor': 'top',
        'text-offset': [0, 1.15],
        'text-allow-overlap': false,
        'text-max-width': 12,
      },
      paint: {
        'text-color': THREAT.accent,
        'text-halo-color': '#0A101D',
        'text-halo-width': 1.5,
      },
    });
  } catch {
    /* glyph/font issues must not break the map — dot/ring still render */
  }

  // Place/road labels ABOVE the whole data stack (WeatherFront-grade
  // readability): the dark basemap ships label-free (dark_nolabels) and this
  // top-most raster paints CARTO's dark_only_labels over radar + warnings.
  // Works over the satellite imagery too, so it stays on for both basemaps.
  // Added last (no beforeId) = top-most layer in the style.
  try {
    map.addSource(BASELABELS_ID, {
      type: 'raster',
      tiles: [BASELABELS_TILES],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap contributors © CARTO',
    });
    map.addLayer({
      id: BASELABELS_ID,
      type: 'raster',
      source: BASELABELS_ID,
      paint: {
        'raster-opacity': 1,
        'raster-fade-duration': 200,
        'raster-resampling': 'linear',
        // Slight floor so dim gray label pixels don't sink into bright echoes.
        'raster-brightness-min': 0.1,
      },
    });
  } catch {
    /* labels are strictly optional — data stack is unaffected */
  }
}
