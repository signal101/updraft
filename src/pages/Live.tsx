// Live — full-screen severe-weather instrument (live.md). MapLibre is lazy
// loaded on this route only. URL-synced view + layer state (/live?z&lat&lon
// &layers=…) so analysts can share exact views.

import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Map as MLMap } from 'maplibre-gl';
import {
  Layers,
  LocateFixed,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { useLocationModal } from '@/components/LocationModal';
import { useSavedLocation } from '@/hooks/useSavedLocation';
import { formatUtcTime } from '@/lib/format';
import {
  CONUS_VIEW,
  LOOP_SPANS,
  bboxOfGeometry,
  buildLiveUrl,
  computeRadarFrames,
  parseBasemap,
  parseLiveMode,
  parseLiveUrl,
  parseLoopSpan,
  parseObsSndLink,
  radarTileUrl,
  serializeObsSndLink,
} from '@/lib/map-utils';
import type { BasemapId, Bbox, LiveMode, LoopSpan, RadarFrame } from '@/lib/map-utils';
import { FRAME_REGIONS, computeFrameRadarFrames, frameImageUrl, regionIdsInBounds } from '@/lib/frames';
import { initialTransportCommand } from '@/lib/transport-cmd';
import type { TransportCommand, TransportTarget } from '@/lib/transport-cmd';
import { DEFAULT_OBS, DEFAULT_RADAR, SITE_PRODUCT_META, isObsProduct, parseObsProduct, parseRadar, serializeRadar } from '@/lib/radar';
import type { ObsProduct, RadarSource } from '@/lib/radar';
import { DEFAULT_MODEL, FIELDS, MODELS, RUN_TOKEN_RE, forecastHour, parseModel, serializeModel } from '@/lib/models';
import type { ModelSelection } from '@/lib/models';
import { createPanesState, panesReducer, parsePaneParam, serializePaneParam } from '@/lib/panes';
import type { PaneId } from '@/lib/panes';
import { resolveNearestSiteId } from '@/lib/nexrad-net';
import { DEFAULT_SAT, SAT_PRODUCTS, SAT_SATELLITE_META, satFrameTileUrl, satProductId } from '@/lib/satellite';
import type { SatFrame, SatSelection } from '@/lib/satellite';
import { cn } from '@/lib/utils';
import { trpc } from '@/providers/trpc';
import { keepPreviousData } from '@tanstack/react-query';
import { useLiveData, layersFromSlugs, layersToSlugs, DEFAULT_LAYERS } from '@/components/live/useLiveData';
import type { LiveLayers } from '@/components/live/useLiveData';
import LayerPanel from '@/components/live/LayerPanel';
import ModeSwitcher from '@/components/live/ModeSwitcher';
import NadocastView from '@/components/live/NadocastView';
import TransportBar, { SiteTransportBar } from '@/components/live/TransportBar';
import type { SiteTransportState, TransportFrame } from '@/components/live/TransportBar';
import FrameClockChip from '@/components/live/FrameClockChip';
import { deepLinkStamp, remapIndexOnRoll, visibilityNext } from '@/components/live/transport-logic';
import SoundingsPanel from '@/components/live/SoundingsPanel';
import SoundingModal from '@/components/live/SoundingModal';
import type { SndViewTarget } from '@/components/live/SoundingModal';
import Legend, { LegendContent } from '@/components/live/Legend';
import ComparePane from '@/components/live/ComparePane';
import type { ComparePanePanel } from '@/components/live/ComparePane';
import type { HomeMarker, MapHit } from '@/components/live/LiveMap';
import { useSiteTileVerdict } from '@/components/live/useSiteTiles';
import { useL2Frames, useL2Status } from '@/components/live/useL2Status';
import { angleKey, cutByNumber, cutsByAngle, elevationLabel, formatVolTime, l2ChipModel, resolutionQualifier } from '@/lib/l2';
import { OVERLAY_KEYS, effectiveOverlays, outlooksVisible, readOverlayPrefs, writeOverlayPref } from '@/lib/overlays';
import type { LayerPrefKey, LayerPrefs, OverlayState } from '@/lib/overlays';
import { approxViewBounds, computeTilesForBounds } from '@/lib/tile-prefetch';

const LiveMap = lazy(() => import('@/components/live/LiveMap'));
const AlertCardStack = lazy(() => import('@/components/live/AlertCardStack'));
import ProductViewer from '@/components/live/ProductViewer';
import { alertCardsForHits, type AlertCardModel } from '@/lib/alert-cards';

/** The national loop playlist for a span (v14 Wave 6): 1H renders via the
 * frame engine — 10 rolling WMS-offset frames served as complete regional
 * images (computeFrameRadarFrames), which is what makes pan/zoom cost zero
 * requests. The longer spans stay on the timestamped USCOMP tile stack:
 * the WMS offsets only roll ~1 h deep, and 3H/6H tiles are immutable-
 * cached so they do not suffer the cold-trickle problem the 1H view had. */
function loopFramesFor(span: LoopSpan): RadarFrame[] {
  if (span === '1h') return computeFrameRadarFrames();
  const spec = LOOP_SPANS[span];
  return computeRadarFrames(spec.count, spec.strideMin);
}

/** RealEarth frame stamp "YYYYMMDDHHMMSS" → valid time (UTC), for the
 * frame clock chip. Returns undefined on a malformed stamp. */
function satStampDate(stamp: string): Date | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp);
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

// ------------------------------------------------- mobile overlay metrics
// Keep in sync with MobileTabBar + TransportBar (v10.6): on <768px the fixed
// MobileTabBar covers the bottom of the map, so the transport bar and the
// layers pill float above it instead of sliding underneath.
/** MobileTabBar: min-h-[52px] tab rows + 1px top border. */
const TAB_BAR_H = 53;
/** Mobile mode rail (v11 Wave 1B): h-10 row pinned just above the tab bar. */
const MODE_RAIL_H = 40;
/** Gap between the mode rail and the transport bar. */
const TRANSPORT_GAP = 8;
/** TransportBar mobile height, measured 90.1px at 390×844: 2px border +
 * pt-1.5 + title row (~21px) + size-8 controls (32px) + sm:hidden label row
 * (~22px) + pb-2. */
const TRANSPORT_H_MOBILE = 90;
/** Transport bottom offset on mobile — its bottom edge clears the tab bar. */
const TRANSPORT_BOTTOM_MOBILE = TAB_BAR_H + MODE_RAIL_H + TRANSPORT_GAP; // 101
/** Layers-pill bottom offset: ~12px above the transport bar at all heights. */
const LAYERS_PILL_BOTTOM = TRANSPORT_BOTTOM_MOBILE + TRANSPORT_H_MOBILE + 12; // 203
/** When no animated source is active the pill drops to just above the mode rail. */
const LAYERS_PILL_BOTTOM_NO_TRANSPORT = TAB_BAR_H + MODE_RAIL_H + 8; // 101

// ------------------------------------------------------------ small hooks

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const fn = () => setMatches(mql.matches);
    mql.addEventListener('change', fn);
    return () => mql.removeEventListener('change', fn);
  }, [query]);
  return matches;
}

interface SelectionValue {
  k: string;
  v: string;
  /** ProbSevere property name → per-field explain chip (spec A4). */
  field?: string;
}

interface Selection {
  hit: MapHit;
  values: SelectionValue[];
  /** External source link (e.g. the SPC watch page for watch polygons). */
  link?: { href: string; label: string };
}

// --------------------------------------------------------------- component

export default function Live() {
  const navigate = useNavigate();
  const savedLocation = useSavedLocation();
  const { openLocationModal } = useLocationModal();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const isWide = useMediaQuery('(min-width: 1280px)');

  // URL-synced view (initial only — after that the map owns it).
  const [initialView] = useState(() => {
    const fromUrl = parseLiveUrl(window.location.search);
    if (fromUrl) return { lng: fromUrl.lng, lat: fromUrl.lat, zoom: fromUrl.zoom };
    if (savedLocation) return { lng: savedLocation.lon, lat: savedLocation.lat, zoom: 6.5 };
    const mobile = window.matchMedia('(max-width: 767px)').matches;
    return { ...CONUS_VIEW, zoom: mobile ? 3.2 : CONUS_VIEW.zoom };
  });

  const [layers, setLayers] = useState<LiveLayers>(() => {
    const slugs = parseLiveUrl(window.location.search)?.layers ?? null;
    if (slugs) return layersFromSlugs(slugs);
    // No deep link: the RADAR mode's persisted overlay choices (per-mode
    // overlay persistence, v11 Wave 2C) re-apply over the defaults.
    return { ...DEFAULT_LAYERS, ...readOverlayPrefs('radar') };
  });
  // Legacy deep link: radar=national:<MRMS product> — those products moved to
  // OBS mode in v11 Wave 1B, so the link lands there (radar resets to n0q).
  const [legacyObs] = useState<ObsProduct | null>(() => {
    const r = parseRadar(new URLSearchParams(window.location.search).get('radar'));
    return r && r.kind === 'national' && isObsProduct(r.product) ? r.product : null;
  });
  // Top-level mode (v11 Wave 1B): five separate map features, each owning the
  // map. URL: &mode= (omit radar); legacy &tab=model → models; a &model= or
  // &obs=/legacy-MRMS link without an explicit mode implies its mode.
  const [mode, setMode] = useState<LiveMode>(() => {
    const q = new URLSearchParams(window.location.search);
    const explicit = q.get('mode');
    if (explicit) return parseLiveMode(explicit);
    if (q.get('tab') === 'model') return 'models';
    if (parseObsProduct(q.get('obs')) || legacyObs) return 'obs';
    if (parseModel(q.get('model'))) return 'models';
    // A &snd=obs:… deep link lands on SOUNDINGS with that station open.
    // (Legacy &snd=model:… links parse to null and fall through.)
    if (parseObsSndLink(q.get('snd'))) return 'soundings';
    return 'radar';
  });
  // Outlook day tab (spec B3) + deep-link params (spec B9), all URL-restored.
  const [day, setDay] = useState<1 | 2 | 3>(() => parseLiveUrl(window.location.search)?.day ?? 1);
  // Radar source (national product / single site + product) — URL-restored
  // via ?radar= (same pattern as ?day=).
  const [radarSource, setRadarSource] = useState<RadarSource>(() => {
    if (legacyObs) return DEFAULT_RADAR;
    return parseRadar(new URLSearchParams(window.location.search).get('radar')) ?? DEFAULT_RADAR;
  });
  // OBS-mode product (MRMS Q2 / echo tops) — URL-restored via ?obs=.
  const [obsProduct, setObsProduct] = useState<ObsProduct>(
    () => legacyObs ?? parseObsProduct(new URLSearchParams(window.location.search).get('obs')) ?? DEFAULT_OBS,
  );
  // OBS-mode optional composite-reflectivity backdrop (default OFF).
  const [obsBackdrop, setObsBackdrop] = useState(false);
  // SATELLITE-mode selection (RealEarth ABI) + GLM lightning overlay toggle.
  const [satSel, setSatSel] = useState<SatSelection>(DEFAULT_SAT);
  const [satGlm, setSatGlm] = useState(false);
  const [satActive, setSatActive] = useState(0);
  // Frames whose tiles 404 (archive gaps) are dropped from the playlist once.
  const satDroppedStampsRef = useRef<Set<string>>(new Set());
  const [satDropped, setSatDropped] = useState(0);
  // SOUNDINGS mode: clicked station (null = panel default = nearest) + the
  // bottom-drawer open flag (mobile/md; on ≥1280 the panel is docked).
  // URL-restored via ?snd=obs:KOUN[@ISO] (deep link also opens the drawer
  // below 1280px).
  const [soundingStation, setSoundingStation] = useState<string | null>(
    () => parseObsSndLink(new URLSearchParams(window.location.search).get('snd'))?.station ?? null,
  );
  // Selected 00/12Z cycle for the sounding panel (null = latest). The panel
  // reports picks through onValidChange; the URL sync serializes it.
  const [soundingValid, setSoundingValid] = useState<string | null>(
    () => parseObsSndLink(new URLSearchParams(window.location.search).get('snd'))?.valid ?? null,
  );
  const [soundingOpen, setSoundingOpen] = useState(
    () => parseObsSndLink(new URLSearchParams(window.location.search).get('snd')) != null,
  );
  // Full-window sounding modal (v12 Wave 3C) — URL-restored via &sndview=1
  // (extends &snd=obs:…: that station/cycle when present, else the
  // observed-RAOB default view).
  const [sndView, setSndView] = useState<SndViewTarget | null>(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('sndview') !== '1') return null;
    const link = parseObsSndLink(q.get('snd'));
    return { kind: 'raob', station: link?.station ?? null, valid: link?.valid ?? null };
  });
  // Numerical-model preview (HRRR/GFS/NAM) — URL-restored via ?model= (same
  // pattern as ?radar=); null = model overlay off.
  const [modelSel, setModelSel] = useState<ModelSelection | null>(
    () => parseModel(new URLSearchParams(window.location.search).get('model')),
  );
  // Pinned model run (?run=20260803_1500); null = latest run.
  const [modelRunToken, setModelRunToken] = useState<string | null>(() => {
    const v = new URLSearchParams(window.location.search).get('run');
    return v && RUN_TOKEN_RE.test(v) ? v : null;
  });
  // Field change re-seeds the slider from the field's default opacity
  // (full-coverage fields wash out at high opacity).
  const [modelOpacity, setModelOpacity] = useState(() =>
    modelSel ? FIELDS[modelSel.field].defaultOpacity : FIELDS.refc.defaultOpacity,
  );
  const [modelIndex, setModelIndex] = useState(0);
  // Last successful model-frame image contact (drives the TDS freshness chip).
  const [modelContactAt, setModelContactAt] = useState<number | null>(null);
  // National composite loop — enabled by default. Span presets (1h/3h/6h)
  // pick frame count + stride (map-utils LOOP_SPANS); URL-restored via ?span=.
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [loopSpan, setLoopSpan] = useState<LoopSpan>(
    () => parseLoopSpan(new URLSearchParams(window.location.search).get('span')),
  );
  // Basemap (dark CARTO / Esri satellite) — ?basemap= wins, then the
  // persisted choice, then dark.
  const [basemap, setBasemap] = useState<BasemapId>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('basemap');
    if (fromUrl) return parseBasemap(fromUrl);
    try {
      return parseBasemap(window.localStorage.getItem('updraft:basemap:v1'));
    } catch {
      return 'dark';
    }
  });
  // Satellite tile failures flip this chip on (and fall back to dark).
  const [satUnavailable, setSatUnavailable] = useState(false);
  const [initialStorm] = useState(() => parseLiveUrl(window.location.search)?.storm ?? null);
  const [initialFrameStamp] = useState(() => parseLiveUrl(window.location.search)?.t ?? null);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [reducedClutter, setReducedClutter] = useState(false);

  // Radar loop state. prefers-reduced-motion → start paused (design.md §9).
  // A `t` deep link restores the frame by stamp and starts paused — the link
  // points at one specific scan, not the live loop.
  const [frames, setFrames] = useState<RadarFrame[]>(() => loopFramesFor(loopSpan));
  const [radarActive, setRadarActive] = useState(() => {
    const fr = loopFramesFor(loopSpan);
    if (initialFrameStamp) {
      const idx = fr.findIndex((f) => f.stamp === initialFrameStamp);
      if (idx >= 0) return idx;
    }
    return fr.length - 1;
  });
  const [playing, setPlaying] = useState(
    () =>
      initialFrameStamp == null &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [speed, setSpeed] = useState(1);
  // Always-current mirrors for timer/visibility callbacks (refs never
  // restart the effects that read them).
  const playingRef = useRef(playing);
  playingRef.current = playing;
  // ------------------------------------------------- T3 transport channel
  // The frame-advance clock lives INSIDE LiveMap (a rAF pacer that swaps
  // frames via setPaintProperty/setLayoutProperty directly — no per-frame
  // React re-render of the map). This page publishes play/pause/speed/
  // index-resets by mutating this STABLE command object (passed by ref,
  // ignored by LiveMap's memo comparator); the mirrors below are rewritten
  // every render where the transport is derived. LiveMap reports the
  // visible index back through transportTickRef — used ONLY to update the
  // transport UI (dots, clock chip, counts); the map's own display never
  // round-trips through React.
  const transportCmdRef = useRef<TransportCommand>(
    initialTransportCommand({ national: radarActive, site: 0, satellite: 0, model: 0 }),
  );
  const transportTickRef = useRef<((index: number) => void) | null>(null);
  /** One-shot external index reset (steppers, dot jumps, roll remaps,
   * playlist resets). The payload rides the jump fields so LiveMap never
   * reads a not-yet-rendered state update stale. */
  const jumpTransport = (target: TransportTarget, index: number) => {
    const c = transportCmdRef.current;
    c.jumpTarget = target;
    c.jumpToIndex = index;
    c.jumpNonce += 1;
  };
  const framesNowRef = useRef(frames);
  framesNowRef.current = frames;
  // Tab-hide pause: remembers whether the loop was playing at hide time so
  // returning to the tab auto-resumes — but only then (a manual pause before
  // hiding must stay paused).
  const wasPlayingOnHideRef = useRef(false);

  const [selection, setSelection] = useState<Selection | null>(null);
  // Which pane owns the current selection (drives which map shows the amber
  // highlight + which map "Zoom" fits). Left unless a right-pane hit set it.
  const [selectionPane, setSelectionPane] = useState<PaneId>('left');
  const [fit, setFit] = useState<{ nonce: number; bounds: Bbox; padding?: number } | null>(null);
  const [mapInst, setMapInst] = useState<MLMap | null>(null);
  // Dual-pane compare (v11 Wave 2A): the small pane store owns the split
  // topology (split/active/linked + right-pane mode, deep-linked via &pane=).
  // The LEFT pane's full state stays right here (single-pane behavior is
  // byte-identical); the RIGHT pane's state is a second instance of the
  // live-state shape inside ComparePane. Desktop ≥1280 only — the toggle is
  // hidden and the pane unmounted below that (store state survives resizes).
  const [panes, dispatchPanes] = useReducer(panesReducer, undefined, () =>
    createPanesState(parsePaneParam(new URLSearchParams(window.location.search).get('pane'))),
  );
  const splitActive = isWide && panes.split;
  const activePane: PaneId = splitActive ? panes.active : 'left';
  // NADOCAST is a full-screen viewer (v16): its ML probability plots are
  // non-georeferenced CONUS images, so the mode owns the whole content area —
  // LiveMap is NOT mounted (frees the WebGL context; onReady(null) clears
  // mapInst, and every map effect below no-ops on a null instance), and the
  // layers rail / transport / map overlays stay hidden. Switching away
  // remounts LiveMap with the last camera (initialView reads viewRef below).
  const nadocastFull = mode === 'nadocast';
  const [rightMapInst, setRightMapInst] = useState<MLMap | null>(null);
  const [rightPanel, setRightPanel] = useState<ComparePanePanel | null>(null);
  // RADAR mode: NEXRAD site coverage rings (230 km) toggle + press-and-hold
  // nearest-site result chip (transient).
  const [coverageRings, setCoverageRings] = useState(false);
  const [nearestChip, setNearestChip] = useState<string | null>(null);
  // Geolocate pin — the home marker normally tracks the saved location; a
  // locate-me fix overrides it until the location is set/cleared again.
  const [geoMarker, setGeoMarker] = useState<HomeMarker | null>(null);
  // Last time radar tiles actually finished loading (drives the IEM chip).
  const [radarContactAt, setRadarContactAt] = useState<number | null>(null);
  const [panelOpen, setPanelOpen] = useState(false); // floating (768–1279) / sheet (<768)
  const [sheetTab, setSheetTab] = useState<'layers' | 'legend' | 'sounding'>('layers');
  const [bannerDismissed, setBannerDismissed] = useState(false);

  // ------------------------------------------------- per-mode layer scoping
  // v11 Wave 2C, generalized to the full toggle set in v15: outlook/watch/
  // warning/MCD/ProbSevere overlays (plus the radar raster, LSR, and raster
  // opacity) belong to the RADAR mode — stack defaults there, quiet defaults
  // in every other mode so SATELLITE/OBS/etc. stay clean. Each mode's
  // choices persist separately (updraft:layers:{mode}:v2). RADAR's state
  // remains the URL-synced `layers` object (deep links keep working); other
  // modes read this persisted-overrides map. (State only here — the
  // effective layer memo + change handlers live below the refs/callbacks
  // they use.)
  const [overlayPrefs, setOverlayPrefs] = useState<Partial<Record<LiveMode, LayerPrefs>>>(() => ({
    models: readOverlayPrefs('models'),
    satellite: readOverlayPrefs('satellite'),
    obs: readOverlayPrefs('obs'),
    soundings: readOverlayPrefs('soundings'),
    nadocast: readOverlayPrefs('nadocast'),
  }));

  // RealEarth satellite scan times — fetched EAGERLY on boot (v11 Wave 2D),
  // in parallel with map init instead of waiting for SATELLITE mode entry /
  // style load, so the first mode switch already has a playlist. One small
  // JSON to our own proxy (5-min server TTL); keepPreviousData avoids a
  // transport flicker on re-picks.
  const satProduct = satProductId(satSel);
  const satTimesQ = trpc.satellite.times.useQuery(
    { product: satProduct },
    {
      enabled: true,
      refetchInterval: 300_000,
      retry: 1,
      placeholderData: keepPreviousData,
    },
  );
  const satFailed =
    mode === 'satellite' && (satTimesQ.isError || satTimesQ.data?.ok === false);
  const satStale = satTimesQ.data?.ok === true ? satTimesQ.data.stale : false;
  // Playlist = server frames minus tiles that 404'd (archive gaps).
  const satFrames = useMemo<SatFrame[]>(() => {
    const all = satTimesQ.data?.ok === true ? satTimesQ.data.frames : [];
    if (all.length === 0) return [];
    return all.filter((f) => !satDroppedStampsRef.current.has(f.stamp));
    // satDropped bumps when the dropped-stamp set mutates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [satTimesQ.data, satDropped]);

  const onSatFrameError = useCallback((stamp: string) => {
    if (stamp === 'latest' || satDroppedStampsRef.current.has(stamp)) return;
    satDroppedStampsRef.current.add(stamp);
    setSatDropped((d) => d + 1);
  }, []);

  // Land on the newest frame when a product's playlist first arrives (or the
  // product changes); otherwise clamp the index into range.
  const satInitRef = useRef<string | null>(null);
  useEffect(() => {
    if (satFrames.length === 0) return;
    if (satInitRef.current !== satProduct) {
      satInitRef.current = satProduct;
      const n = satFrames.length - 1;
      setSatActive(n);
      jumpTransport('satellite', n);
    } else {
      const n = Math.min(transportCmdRef.current.indices.satellite, satFrames.length - 1);
      setSatActive(n);
      if (n !== transportCmdRef.current.indices.satellite) jumpTransport('satellite', n);
    }
  }, [satFrames, satProduct]);

  // ----------------------------------------------------------- URL syncing
  const viewRef = useRef(initialView);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const dayRef = useRef(day);
  dayRef.current = day;
  const radarRef = useRef(radarSource);
  radarRef.current = radarSource;
  const modelRef = useRef(modelSel);
  modelRef.current = modelSel;
  const runRef = useRef(modelRunToken);
  runRef.current = modelRunToken;
  const spanRef = useRef(loopSpan);
  spanRef.current = loopSpan;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const obsRef = useRef(obsProduct);
  obsRef.current = obsProduct;
  const soundingStationRef = useRef(soundingStation);
  soundingStationRef.current = soundingStation;
  const soundingValidRef = useRef(soundingValid);
  soundingValidRef.current = soundingValid;
  const sndViewRef = useRef(sndView);
  sndViewRef.current = sndView;
  // Pane store mirrors for the debounced URL sync + keyboard routing.
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const splitActiveRef = useRef(splitActive);
  splitActiveRef.current = splitActive;
  const activePaneRef = useRef(activePane);
  activePaneRef.current = activePane;
  // Deep-link extras (spec B9): selected storm ID + active radar frame stamp.
  const stormRef = useRef<string | null>(initialStorm);
  const frameStampRef = useRef<string | null>(null);
  const urlTimerRef = useRef<number | undefined>(undefined);
  const pushUrl = useCallback(() => {
    window.clearTimeout(urlTimerRef.current);
    urlTimerRef.current = window.setTimeout(() => {
      // Model/obs params only serialize in their own mode — a &model= or
      // &obs= link without an explicit mode implies that mode on load, so
      // leaving them on a radar-mode URL would boomerang the reload.
      const m = modeRef.current;
      navigate(
        buildLiveUrl(viewRef.current, layersToSlugs(layersRef.current), {
          storm: stormRef.current,
          t: frameStampRef.current,
          day: dayRef.current,
          radar: serializeRadar(radarRef.current),
          model: m === 'models' && modelRef.current ? serializeModel(modelRef.current) : null,
          run: m === 'models' && modelRef.current ? runRef.current : null,
          span: spanRef.current,
          basemap: basemapRef.current,
          mode: m,
          obs: m === 'obs' ? obsRef.current : null,
          snd: m === 'soundings' && soundingStationRef.current
            ? serializeObsSndLink(soundingStationRef.current, soundingValidRef.current)
            : null,
          sndview: m === 'soundings' && sndViewRef.current ? '1' : null,
          // Dual-pane compare: the right pane's mode rides the URL only while
          // the split is actually on screen (≥1280); single pane omits it.
          pane: splitActiveRef.current ? serializePaneParam(panesRef.current) : null,
        }),
        { replace: true },
      );
    }, 400);
  }, [navigate]);
  const onMoveEnd = useCallback(
    (v: { lng: number; lat: number; zoom: number }) => {
      viewRef.current = v;
      pushUrl();
    },
    [pushUrl],
  );
  const onLayersChange = useCallback(
    (next: LiveLayers) => {
      setLayers(next);
      layersRef.current = next;
      pushUrl();
    },
    [pushUrl],
  );

  // Effective per-mode layer state (see the state block above): RADAR reads
  // its URL-synced layer state; every other mode reads its persisted
  // overrides over its mode-appropriate defaults (quiet, except OBS which
  // owns the LSR default).
  const effectiveLayers = useMemo<LiveLayers>(() => {
    if (mode === 'radar') return layers;
    return {
      ...effectiveOverlays(mode, DEFAULT_LAYERS, overlayPrefs[mode]),
      radarOpacity: overlayPrefs[mode]?.radarOpacity ?? DEFAULT_LAYERS.radarOpacity,
    };
  }, [mode, layers, overlayPrefs]);
  const effectiveLayersRef = useRef(effectiveLayers);
  effectiveLayersRef.current = effectiveLayers;
  // The boolean-toggle subset (drives the legend, the 1/2/3 outlook-day
  // shortcut, and the panel's OVERLAYS section).
  const overlays = useMemo<OverlayState>(() => {
    const l = effectiveLayers;
    return {
      radar: l.radar,
      cat: l.cat,
      torn: l.torn,
      hail: l.hail,
      wind: l.wind,
      watches: l.watches,
      warnings: l.warnings,
      mcd: l.mcd,
      sps: l.sps,
      probsevere: l.probsevere,
      lsr: l.lsr,
    };
  }, [effectiveLayers]);
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  // RADAR-mode layer toggles (the panel's main sections) persist too —
  // per-mode persistence covers every mode (updraft:layers:radar:v2 is
  // re-applied on load when the URL carries no explicit layers param).
  useEffect(() => {
    for (const k of OVERLAY_KEYS) writeOverlayPref('radar', k, layers[k]);
    writeOverlayPref('radar', 'radarOpacity', layers.radarOpacity);
  }, [layers]);
  const onOverlayChange = useCallback(
    (key: LayerPrefKey, v: boolean | number) => {
      const m = modeRef.current;
      writeOverlayPref(m, key, v);
      if (m === 'radar') {
        const cur = layersRef.current;
        onLayersChange(
          key === 'radarOpacity'
            ? { ...cur, radarOpacity: typeof v === 'number' ? v : cur.radarOpacity }
            : { ...cur, [key]: Boolean(v) },
        );
      } else {
        setOverlayPrefs((p) => ({ ...p, [m]: { ...p[m], [key]: v } as LayerPrefs }));
      }
    },
    [onLayersChange],
  );
  // The panel always edits the ACTIVE mode's effective layers: in RADAR mode
  // that's the URL-synced state itself; in any other mode each changed
  // toggle writes through to that mode's persisted prefs.
  const onPanelLayersChange = useCallback(
    (next: LiveLayers) => {
      const m = modeRef.current;
      if (m === 'radar') {
        onLayersChange(next);
        return;
      }
      const cur = effectiveLayersRef.current;
      const patch: LayerPrefs = {};
      for (const k of OVERLAY_KEYS) {
        if (next[k] !== cur[k]) patch[k] = next[k];
      }
      if (next.radarOpacity !== cur.radarOpacity) patch.radarOpacity = next.radarOpacity;
      for (const [k, v] of Object.entries(patch)) {
        writeOverlayPref(m, k as LayerPrefKey, v);
      }
      setOverlayPrefs((p) => ({ ...p, [m]: { ...p[m], ...patch } }));
    },
    [onLayersChange],
  );

  // Mode-effective layers for the data plane: the LSR feed only fetches in
  // OBS mode (its toggle lives there), and model frames only fetch in MODELS
  // mode. Map visibility is gated separately via modeVisibility(mode). The
  // per-mode layers ride along so opting into e.g. warnings in SATELLITE
  // mode also enables the underlying query.
  const dataLayers = useMemo<LiveLayers>(
    () => ({ ...effectiveLayers, lsr: effectiveLayers.lsr && mode === 'obs' }),
    [effectiveLayers, mode],
  );
  const data = useLiveData(dataLayers, day, mode === 'models' ? modelSel : null, modelRunToken);
  const onDayChange = useCallback(
    (next: 1 | 2 | 3) => {
      setDay(next);
      dayRef.current = next;
      pushUrl();
    },
    [pushUrl],
  );
  const onRadarSourceChange = useCallback(
    (next: RadarSource) => {
      setRadarSource(next);
      radarRef.current = next;
      pushUrl();
    },
    [pushUrl],
  );
  // National loop span preset: rebuild the frame list at the new stride and
  // land on the latest frame (the loop never points at a future stamp).
  const onLoopSpanChange = useCallback(
    (next: LoopSpan) => {
      setLoopSpan(next);
      spanRef.current = next;
      const fr = loopFramesFor(next);
      setFrames(fr);
      setRadarActive(fr.length - 1);
      jumpTransport('national', fr.length - 1);
      pushUrl();
    },
    [pushUrl],
  );

  // Basemap switch: persist the choice (updraft:basemap:v1) + deep-link it.
  const onBasemapChange = useCallback(
    (next: BasemapId) => {
      setBasemap(next);
      basemapRef.current = next;
      try {
        window.localStorage.setItem('updraft:basemap:v1', next);
      } catch {
        /* storage unavailable */
      }
      pushUrl();
    },
    [pushUrl],
  );

  // Esri tiles failing → honest chip + fall back to dark (LiveMap counts
  // sustained source errors before firing this).
  const onBasemapError = useCallback(() => {
    if (basemapRef.current !== 'satellite') return;
    onBasemapChange('dark');
    setSatUnavailable(true);
    window.setTimeout(() => setSatUnavailable(false), 8000);
  }, [onBasemapChange]);

  // Top-level mode switch (buttons + r/m/s/o/u keys). Entering MODELS with
  // the overlay off turns it on at the default selection — the mode's whole
  // point is the model map.
  const onModeChange = useCallback(
    (next: LiveMode) => {
      if (next === modeRef.current) return;
      setMode(next);
      modeRef.current = next;
      if (next === 'models' && !modelRef.current) {
        setModelSel(DEFAULT_MODEL);
        modelRef.current = DEFAULT_MODEL;
      }
      pushUrl();
    },
    [pushUrl],
  );

  const onObsChange = useCallback(
    (next: ObsProduct) => {
      setObsProduct(next);
      obsRef.current = next;
      pushUrl();
    },
    [pushUrl],
  );

  const onModelChange = useCallback(
    (next: ModelSelection | null) => {
      const prev = modelRef.current;
      setModelSel(next);
      modelRef.current = next;
      if (next && prev) {
        // Field switch re-seeds the opacity slider from the field default.
        if (next.field !== prev.field) {
          setModelOpacity(FIELDS[next.field].defaultOpacity);
        }
        // A run token is only meaningful for its model — drop it on switch.
        if (next.model !== prev.model) {
          setModelRunToken(null);
          runRef.current = null;
        }
      }
      pushUrl();
    },
    [pushUrl],
  );
  // Run picker: pin a run token (null = latest). Reset the transport index —
  // the frames query re-keys and the run-change effect then lands on the
  // latest frame of the new run.
  const onModelRunChange = useCallback(
    (token: string | null) => {
      setModelRunToken(token);
      runRef.current = token;
      setModelIndex(0);
      jumpTransport('model', 0);
      pushUrl();
    },
    [pushUrl],
  );
  // Click on a radar site dot → switch to that site (keep the current site
  // product when already in site mode, else default N0Q reflectivity).
  const onSiteSelect = useCallback(
    (id4: string) => {
      const cur = radarRef.current;
      onRadarSourceChange({
        kind: 'site',
        site: id4,
        product: cur.kind === 'site' ? cur.product : 'ref',
      });
    },
    [onRadarSourceChange],
  );

  // RADAR-mode press-and-hold (≥600 ms, ≤10 px travel — LiveMap owns the
  // gesture + radial indicator): snap to the nearest tile-servable NEXRAD
  // site via the shared fetch-bus registry and show the transient chip.
  const onPressHold = useCallback(
    (lat: number, lon: number) => {
      void resolveNearestSiteId(lat, lon).then((id4) => {
        if (!id4) return;
        onSiteSelect(id4);
        setNearestChip(id4);
        window.setTimeout(() => setNearestChip((c) => (c === id4 ? null : c)), 4000);
      });
    },
    [onSiteSelect],
  );

  // ------------------------------------------------------ dual-pane compare
  // SPLIT toggle (button + 'v' key, ≥1280 only). The right pane mounts with
  // the store's rightMode; collapsing returns focus to the left pane.
  const onToggleSplit = useCallback(() => {
    dispatchPanes({ type: 'toggleSplit' });
    pushUrl();
  }, [pushUrl]);
  const onToggleLinked = useCallback(() => {
    dispatchPanes({ type: 'setLinked', linked: !panesRef.current.linked });
  }, []);
  const onRightModeChange = useCallback(
    (next: LiveMode) => {
      dispatchPanes({ type: 'setRightMode', mode: next });
      pushUrl();
    },
    [pushUrl],
  );
  // Mode keyboard shortcuts target the ACTIVE pane when split.
  const onPaneModeKey = useCallback(
    (next: LiveMode) => {
      if (activePaneRef.current === 'right') onRightModeChange(next);
      else onModeChange(next);
    },
    [onModeChange, onRightModeChange],
  );

  // Camera sync (LINK on, default): moving one map moves the other. The
  // guard flag blocks the echo listener re-entry; the epsilon check stops
  // any residual async echo from ping-ponging sub-pixel corrections.
  useEffect(() => {
    if (!splitActive || !panes.linked || !mapInst || !rightMapInst) return;
    let guard = false;
    const follow = (from: MLMap, to: MLMap) => () => {
      if (guard) return;
      const c = from.getCenter();
      const z = from.getZoom();
      const tc = to.getCenter();
      if (
        Math.abs(tc.lng - c.lng) < 1e-6 &&
        Math.abs(tc.lat - c.lat) < 1e-6 &&
        Math.abs(to.getZoom() - z) < 1e-6
      ) {
        return;
      }
      guard = true;
      try {
        to.jumpTo({ center: c, zoom: z, bearing: from.getBearing(), pitch: from.getPitch() });
      } finally {
        guard = false;
      }
    };
    const leftToRight = follow(mapInst, rightMapInst);
    const rightToLeft = follow(rightMapInst, mapInst);
    mapInst.on('move', leftToRight);
    rightMapInst.on('move', rightToLeft);
    leftToRight(); // opening the split (or re-linking) aligns right to left
    return () => {
      mapInst.off('move', leftToRight);
      rightMapInst.off('move', rightToLeft);
    };
  }, [splitActive, panes.linked, mapInst, rightMapInst]);

  // Single-site `-0` tiles are "latest scan" — re-key the raster source every
  // 2 min so fresh scans flow in (same trick as the composite's stamp roll).
  const [siteTick, setSiteTick] = useState(0);
  useEffect(() => {
    if (radarSource.kind !== 'site') return;
    const id = window.setInterval(() => setSiteTick((t) => t + 1), 120_000);
    return () => window.clearInterval(id);
  }, [radarSource.kind]);

  // OBS-mode MRMS/echo-tops tiles are also "latest" products with no time
  // token in the URL — the same 2-min re-key (same trick as siteTick) keeps
  // ud-obs-single from freezing until a product change.
  const [obsTick, setObsTick] = useState(0);
  useEffect(() => {
    if (mode !== 'obs') return;
    const id = window.setInterval(() => setObsTick((t) => t + 1), 120_000);
    return () => window.clearInterval(id);
  }, [mode]);

  // Keep the deep-link radar stamp pointed at the active frame — but ONLY
  // while paused. `t=…` is a share-a-specific-scan deep link: the moment
  // playback (re)starts it leaves the URL (camera/layers stay), and while
  // playing the location bar never churns. The stamp is only meaningful for
  // the national USCOMP loop.
  useEffect(() => {
    frameStampRef.current = deepLinkStamp({
      playing,
      eligible: radarSource.kind === 'national' && radarSource.product === 'n0q',
      stamp: frames[radarActive]?.stamp ?? null,
    });
  }, [frames, radarActive, radarSource, playing]);
  // Wave 3B: EVERY single-site product runs through OUR Level-2 engine.
  // Poll the engine status while site mode owns the radar layer; the chip
  // model decides which tiles mount (engine / IEM fallback / none). The
  // loop frame list rides the active product (frame readiness is per-product).
  const l2Active = mode === 'radar' && layers.radar && radarSource.kind === 'site';
  const l2Engine = useL2Status(l2Active && radarSource.kind === 'site' ? radarSource.site : null, l2Active);
  const l2Model = useMemo(
    () => l2ChipModel(l2Engine.state, l2Engine.status?.time ?? null),
    [l2Engine],
  );
  const l2Loop = useL2Frames(
    l2Active && radarSource.kind === 'site' ? radarSource.site : null,
    radarSource.kind === 'site' ? radarSource.product : 'ref',
    l2Active && l2Engine.state === 'ready',
  );
  // TILT selector state (1-based cut), reset per site; clamped to the cuts
  // the active product actually carries once the engine reports.
  const [l2Tilt, setL2Tilt] = useState(1);
  const l2Site = radarSource.kind === 'site' ? radarSource.site : null;
  useEffect(() => {
    setL2Tilt(1);
  }, [l2Site]);
  // Site loop frame index — lands on the latest ready frame whenever the
  // frame set changes (archive prefetch lands progressively), clamps on
  // shrink. Scrubs/pauses stay put.
  const [siteActive, setSiteActive] = useState(0);
  const siteFramesKey = l2Loop.readyFrames.map((f) => f.vol).join(',');
  const siteFramesKeyRef = useRef('');
  useEffect(() => {
    if (siteFramesKeyRef.current !== siteFramesKey) {
      siteFramesKeyRef.current = siteFramesKey;
      const n = Math.max(0, l2Loop.readyFrames.length - 1);
      setSiteActive(n);
      jumpTransport('site', n);
    } else {
      const n = Math.min(transportCmdRef.current.indices.site, Math.max(0, l2Loop.readyFrames.length - 1));
      setSiteActive(n);
      if (n !== transportCmdRef.current.indices.site) jumpTransport('site', n);
    }
  }, [siteFramesKey, l2Loop.readyFrames.length]);
  // TILT selector entries — ONE button per unique elevation ANGLE (split-cut
  // VCPs scan 0.5° twice: surveillance cut carries REF/ZDR/CC/KDP, Doppler
  // cut carries VEL/SRV/SW). Each angle maps to the cut carrying the ACTIVE
  // product, so a velocity tilt never 404s every tile.
  const l2TiltCuts = useMemo(() => {
    if (!l2Engine.status?.cuts || !radarSource || radarSource.kind !== 'site') return null;
    return cutsByAngle(l2Engine.status.cuts, l2Engine.status.products ?? null, radarSource.product);
  }, [l2Engine.status, radarSource]);
  // Product change → remap the current ANGLE to its valid cut, keeping the
  // angle whenever the new product scans it.
  useEffect(() => {
    if (!l2TiltCuts || l2TiltCuts.length === 0) return;
    const curCut = l2Engine.status?.cuts?.find((c) => c.cut === l2Tilt);
    const curAngle = curCut ? angleKey(curCut.elevation) : null;
    const keep = curAngle ? l2TiltCuts.find((a) => angleKey(a.angle) === curAngle) : undefined;
    const next = keep ?? l2TiltCuts[0];
    if (next.cut !== l2Tilt) setL2Tilt(next.cut);
  }, [l2TiltCuts, l2Tilt, l2Engine.status]);


  // ---------------------------------------------------- unified transport
  // One play/pause/scrub transport drives the ACTIVE MODE's animated source —
  // radar loop only in RADAR, model frames only in MODELS, satellite frames
  // only in SATELLITE; never two transports at once. Site mode is NOT a
  // transport target — single-site recency indexes are byte-identical copies
  // of the latest scan (verified 2026-08), so scrubbing them would be fake;
  // site mode shows a static LATEST SCAN chip instead. Loops wrap (last frame
  // → first); speed 1×/2×/4× ≈ 900/450/225 ms.
  const isNatLoop = radarSource.kind === 'national' && radarSource.product === 'n0q';
  const modelActive =
    mode === 'models' && modelSel != null && !data.modelFailed && data.modelTimes.length > 0;
  const radarAnimated = layers.radar && loopEnabled;
  // Wave 3B: site mode IS a transport target again — REAL frames from the
  // TDS archive (last 12 volumes, engine-decoded). The fake-recency-index
  // wound is healed honestly: frames exist only when the archive prefetch
  // has decoded them; the warming chip counts down the rest.
  const siteLoopActive =
    mode === 'radar' &&
    radarSource.kind === 'site' &&
    radarAnimated &&
    l2Engine.state === 'ready' &&
    l2Loop.readyFrames.length > 1;
  const transportTarget: 'model' | 'national' | 'satellite' | 'site' | null =
    mode === 'models'
      ? modelActive
        ? 'model'
        : null
      : mode === 'radar'
        ? siteLoopActive
          ? 'site'
          : isNatLoop && radarAnimated
            ? 'national'
            : null
        : mode === 'satellite'
          ? satFrames.length > 0
            ? 'satellite'
            : null
          : null;

  const transportFrames = useMemo<TransportFrame[]>(() => {
    if (transportTarget === 'model' && modelSel) {
      return data.modelTimes.map((iso, i) => {
        const d = new Date(iso);
        const fh = forecastHour(modelSel.model, i);
        return {
          key: iso,
          label: `f${String(fh).padStart(2, '0')} · ${formatUtcTime(d)}`,
          title: `Forecast hour ${fh} · valid ${iso}`,
          date: d,
        };
      });
    }
    if (transportTarget === 'national') {
      const newest = frames[frames.length - 1]?.date;
      return frames.map((f) => ({
        key: f.stamp,
        label: formatUtcTime(f.date),
        title: `Valid ${formatUtcTime(f.date)}${
          newest ? ` · −${Math.max(0, Math.round((newest.getTime() - f.date.getTime()) / 60000))} min` : ''
        }`,
        date: f.date,
      }));
    }
    if (transportTarget === 'satellite') {
      return satFrames.map((f) => ({
        key: f.stamp,
        label: f.label,
        title: `Valid ${f.label}`,
        date: satStampDate(f.stamp),
      }));
    }
    if (transportTarget === 'site') {
      return l2Loop.readyFrames.map((f) => ({
        key: f.vol,
        label: formatVolTime(f.time),
        title: `Volume ${f.vol} · valid ${formatVolTime(f.time)}`,
        date: new Date(f.time),
      }));
    }
    return [];
  }, [transportTarget, modelSel, data.modelTimes, frames, satFrames, l2Loop.readyFrames]);

  const transportIndex =
    transportTarget === 'model'
      ? modelIndex
      : transportTarget === 'satellite'
        ? satActive
        : transportTarget === 'site'
          ? siteActive
          : radarActive;
  // T3: publish the transport to LiveMap's in-map pacer (stable ref object,
  // rewritten every render — never a prop the memoized map would compare).
  transportCmdRef.current.target = transportTarget;
  transportCmdRef.current.playing = playing;
  transportCmdRef.current.speed = speed;
  transportCmdRef.current.indices = {
    national: radarActive,
    site: siteActive,
    satellite: satActive,
    model: modelIndex,
  };
  // The pacer's visible-index report feeds ONLY the transport UI below
  // (dots, clock chip, counts) — same state writes the old scheduler made,
  // minus the URL work (scrubbing writes `t`, playing does not).
  const transportTargetRef = useRef(transportTarget);
  transportTargetRef.current = transportTarget;
  transportTickRef.current = (i: number) => {
    const t = transportTargetRef.current;
    if (t === 'model') setModelIndex(i);
    else if (t === 'satellite') setSatActive(i);
    else if (t === 'site') setSiteActive(i);
    else if (t === 'national') setRadarActive(i);
  };
  // Active transport frame for the floating clock chip (valid time, local +
  // UTC). Clamped the same way TransportBar clamps so the chip never reads
  // past a shrinking playlist.
  const clockFrame =
    transportTarget && transportFrames.length > 0
      ? transportFrames[Math.min(Math.max(transportIndex, 0), transportFrames.length - 1)]
      : null;
  const clockLive =
    clockFrame != null && playing && transportIndex >= transportFrames.length - 1;
  // "SUPER-RES REFLECTIVITY · 0.5° · 12 FRAMES" — honest qualifier: SUPER-RES
  // only when the tilt-1 gate spacing is ≤ 250 m, LEGACY otherwise.
  const siteTransportTitle = useMemo(() => {
    if (radarSource.kind !== 'site') return '';
    const qual = resolutionQualifier(l2Engine.status);
    const product = SITE_PRODUCT_META[radarSource.product].label.toUpperCase();
    const cut = cutByNumber(l2Engine.status, l2Tilt);
    const tilt = cut ? ` · ${elevationLabel(cut.elevation)}` : '';
    const n = l2Loop.readyFrames.length;
    return `${qual} ${product}${tilt} · ${n} FRAME${n === 1 ? '' : 'S'}`;
  }, [radarSource, l2Engine.status, l2Tilt, l2Loop.readyFrames.length]);
  const transportTitle =
    transportTarget === 'model' && modelSel
      ? `${MODELS[modelSel.model].label} · ${FIELDS[modelSel.field].short}`
      : transportTarget === 'satellite'
        ? `${SAT_SATELLITE_META[satSel.sat].label.toUpperCase()} · ${
            SAT_PRODUCTS[satSel.product]?.label.toUpperCase() ?? satSel.product.toUpperCase()
          }`
        : transportTarget === 'site'
          ? siteTransportTitle
          : `NATIONAL LOOP · ${LOOP_SPANS[loopSpan].label}`;

  // Site mode = static latest scan: the transport slot still renders (Wave
  // 2C — an empty slot read as broken), with a visibly-disabled play button
  // that explains WHY, a VIEW NATIONAL LOOP quick action, and an honest
  // tile-health status (loading → echoes / no-echoes / unavailable). The
  // time is the last successful tile contact — IEM does not expose the
  // scan's valid time.
  const showSiteChip =
    mode === 'radar' && radarSource.kind === 'site' && layers.radar && !transportTarget;
  const siteVerdict = useSiteTileVerdict(radarSource, siteTick);
  // Dismissal is keyed to site+product+verdict: a verdict CHANGE (clear air
  // → echoes, or the 2-min refresh flipping the state) re-shows the chip.
  const [siteStatusDismissed, setSiteStatusDismissed] = useState<string | null>(null);
  // L2 engine owns the N0Q tile-health story while it's alive; an engine
  // error falls back to the IEM tile verdict (the mounted source IS IEM).
  const siteTransportState: SiteTransportState =
    l2Active && l2Engine.state !== 'error'
      ? l2Engine.state === 'ready'
        ? 'ok'
        : 'loading'
      : siteVerdict === 'idle' || siteVerdict === 'loading'
        ? 'loading'
        : siteStatusDismissed === `${radarSource.kind === 'site' ? radarSource.site : ''}:${radarSource.kind === 'site' ? radarSource.product : ''}:${siteVerdict}`
          ? 'ok'
          : siteVerdict;
  const onViewNationalLoop = useCallback(() => {
    // The map is already centered on the site (selection flies there) — the
    // national mosaic loop simply takes over the same view.
    onRadarSourceChange({ kind: 'national', product: 'n0q' });
  }, [onRadarSourceChange]);

  const onTransportIndex = useCallback(
    (i: number) => {
      if (transportTarget === 'model') {
        setModelIndex(i);
      } else if (transportTarget === 'satellite') {
        setSatActive(i);
      } else if (transportTarget === 'site') {
        setSiteActive(i);
      } else {
        setRadarActive(i);
        pushUrl(); // scrubbed national frame → t deep link
      }
      // T3: carry the scrub to the in-map pacer (steppers while paused,
      // timeline dot clicks, [ ] keys all land here).
      if (transportTarget) jumpTransport(transportTarget, i);
    },
    [transportTarget, pushUrl],
  );
  // Play strips `t` from the URL immediately (the deep link is a PAUSED-scan
  // share); pause writes it at the current frame. Both clear the tab-hide
  // resume mark — a manual transport choice always wins over auto-resume.
  const onTransportPlay = useCallback(() => {
    wasPlayingOnHideRef.current = false;
    setPlaying(true);
    frameStampRef.current = null;
    pushUrl();
  }, [pushUrl]);
  const onTransportPause = useCallback(() => {
    wasPlayingOnHideRef.current = false;
    setPlaying(false);
    pushUrl();
  }, [pushUrl]);

  // Reset/clamp the model frame index when the run (or frame count) changes:
  // a new run starts on the latest frame; a shrink clamps in place.
  const modelRunRef = useRef<string | null>(null);
  useEffect(() => {
    const count = data.modelTimes.length;
    if (data.modelRun && data.modelRun !== modelRunRef.current) {
      modelRunRef.current = data.modelRun;
      const n = Math.max(0, count - 1);
      setModelIndex(n);
      jumpTransport('model', n);
    } else {
      const n = Math.min(transportCmdRef.current.indices.model, Math.max(0, count - 1));
      setModelIndex(n);
      if (n !== transportCmdRef.current.indices.model) jumpTransport('model', n);
    }
  }, [data.modelRun, data.modelTimes.length]);

  // Cold-run warming hint: a fresh run's first GetMap can take 15–40 s
  // (cold GRIB read upstream). Show "warming model…" in the transport until
  // the first model frame image actually produces a sourcedata contact for
  // the current model key, capped at 45 s.
  const modelWarmKey = modelActive
    ? `${serializeModel(modelSel!)}|${data.modelRunToken ?? ''}|${data.modelTimes.join(',')}`
    : null;
  const [modelWarming, setModelWarming] = useState(false);
  const warmKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (modelWarmKey === null) {
      warmKeyRef.current = null;
      setModelWarming(false);
      return undefined;
    }
    if (warmKeyRef.current !== modelWarmKey) {
      warmKeyRef.current = modelWarmKey;
      setModelWarming(true);
      const id = window.setTimeout(() => setModelWarming(false), 45_000);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [modelWarmKey]);
  const onModelContact = useCallback((t: number) => {
    setModelContactAt(t);
    setModelWarming(false);
  }, []);

  // Frame-level honesty (v11 Wave 1C): a frame whose upstream GetMap 400s
  // (e.g. RAP 1-h precip has no f00 — the accumulation starts at f01) must
  // never read as a silent blank map. LiveMap reports failed frame indexes
  // per model key; the active frame being failed shows the amber chip.
  const modelFailedFramesRef = useRef<Set<number>>(new Set());
  const [modelFailedFrames, setModelFailedFrames] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    modelFailedFramesRef.current = new Set();
    setModelFailedFrames(new Set());
  }, [modelWarmKey]);
  const onModelFrameError = useCallback((index: number) => {
    if (modelFailedFramesRef.current.has(index)) return;
    modelFailedFramesRef.current.add(index);
    setModelFailedFrames(new Set(modelFailedFramesRef.current));
  }, []);
  const modelFrameFailed = modelActive && modelFailedFrames.has(modelIndex);

  // ------------------------------------------------------------ play loop
  // T3: the frame-advance clock moved INSIDE LiveMap (rAF pacer reading
  // transportCmdRef — same clock-anchored cadence, newest-frame dwell, and
  // A/B readiness gating as the v14 Wave 8 scheduler it replaces). This
  // page keeps only the gate object LiveMap fills (passed through so the
  // pacer can hold frame k until k+1 is buffered) and the transport UI.
  const frameGateRef = useRef<{ engineOn: boolean; ready: Set<string> }>({ engineOn: false, ready: new Set() });

  // Roll the frame list forward every minute (new 5-min boundary). The
  // active frame is remapped by STAMP (remapIndexOnRoll), never by index —
  // keeping the index would silently jump the view 5 min newer on each
  // roll. Playing at the live edge tracks the new newest; a paused frame
  // that aged out clamps to the oldest survivor and STAYS paused.
  useEffect(() => {
    const id = window.setInterval(() => {
      const prev = framesNowRef.current;
      const next = loopFramesFor(spanRef.current);
      if (next[next.length - 1]?.stamp === prev[prev.length - 1]?.stamp) return;
      setFrames(next);
      // The command mirror holds radarActive as of the last render (the
      // index only changes through render-driven setState), so the remap
      // computes off it directly — the jump command then carries the
      // remapped index to LiveMap's pacer WITH the new frames prop.
      const remapped = remapIndexOnRoll(
        prev.map((f) => f.stamp),
        next.map((f) => f.stamp),
        transportCmdRef.current.indices.national,
        playingRef.current,
      );
      setRadarActive(remapped);
      jumpTransport('national', remapped);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // ---------------------------------------------------- first-paint boost
  // (v11 Wave 2D) — on a RADAR-mode boot, immediately warm the LATEST mosaic
  // frame's tiles for the initial viewport at zoom−1 and zoom+1 (coarse first
  // paint, sharp follows) through the tile proxy. This fires at first commit —
  // before MapLibre finishes initializing and before the loop sources attach —
  // so the map's first tile requests hit an already-warm browser/server cache
  // instead of paying ~0.7–0.9 s per tile direct-from-origin. Small, parallel,
  // low-priority; failures are silent (the normal source path still loads).
  useEffect(() => {
    if (mode !== 'radar' || radarSource.kind !== 'national' || radarSource.product !== 'n0q') return;
    // v14 Wave 6 frame path (1H): first paint needs the newest frame's 15
    // regional images, not tiles — warm those through the SW/server frame
    // cache so MapLibre's image-source fetch hits an already-warm cache.
    if (loopSpan === '1h') {
      const latestFrame = computeFrameRadarFrames().at(-1);
      if (!latestFrame) return;
      let frameCancelled = false;
      void Promise.allSettled(
        FRAME_REGIONS.map(async (region) => {
          const res = await fetch(frameImageUrl(region.id, latestFrame.frameOffset, Date.now()), {
            priority: 'low',
          } as RequestInit);
          await res.arrayBuffer().catch(() => undefined);
          if (frameCancelled) return;
        }),
      );
      return () => {
        frameCancelled = true;
      };
    }
    const spec = LOOP_SPANS[loopSpan];
    const latest = computeRadarFrames(1, spec.strideMin)[0];
    if (!latest) return;
    const template = radarTileUrl(latest.stamp);
    const zBase = Math.max(2, Math.round(initialView.zoom));
    const urls = new Set<string>();
    for (const z of [zBase - 1, Math.min(zBase + 1, 7)]) {
      const bounds = approxViewBounds(initialView, z, window.innerWidth, window.innerHeight);
      for (const u of computeTilesForBounds(bounds, z, template, 12)) urls.add(u);
    }
    let cancelled = false;
    void Promise.allSettled(
      [...urls].map(async (u) => {
        const res = await fetch(u, { priority: 'low' } as RequestInit);
        // Read the body so the response fully lands in the HTTP/SW cache.
        await res.arrayBuffer().catch(() => undefined);
        if (cancelled) return;
      }),
    );
    return () => {
      cancelled = true;
    };
    // Mount-only first paint; mode/radar/span/view are boot-time constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------- loop tile warming
  // (v11 Wave 2C) — warm the browser HTTP cache for every frame of the
  // active loop at the current viewport so scrub/play is instant after one
  // pass (the "map loads in sections" complaint). Serial, low-priority,
  // capped at 200 requests; aborted on mode/playlist change; tiles the
  // service worker or a previous pass already holds are skipped. Progress
  // shows as a subtle "WARMING LOOP…" in the transport title area and
  // disappears when done.
  const [loopWarm, setLoopWarm] = useState<{ done: number; total: number } | null>(null);
  const warmedTilesRef = useRef<Set<string>>(new Set());
  const framesKey = frames.map((f) => f.stamp).join(',');
  const satFramesKey = satFrames.map((f) => f.stamp).join(',');
  useEffect(() => {
    if (!mapInst || (transportTarget !== 'national' && transportTarget !== 'satellite')) {
      setLoopWarm(null);
      return;
    }
    // v14 Wave 6: the national 1H playlist renders via the frame engine —
    // warm the 150 regional frame images (10 offsets × 15 regions) instead
    // of per-zoom tile sets. Bucket-busted URLs make each content roll a
    // fresh pass; the SW frame cache + server warmer do the heavy lifting,
    // so this is mostly a no-op confirming warmth.
    const framePath = transportTarget === 'national' && frames.length > 0 && frames.every((f) => f.frameOffset);
    const templates =
      transportTarget === 'national'
        ? frames.map((f) => radarTileUrl(f.stamp))
        : satFrames.map((f) => satFrameTileUrl(satProduct, f.stamp));
    if (!framePath && templates.length === 0) {
      setLoopWarm(null);
      return;
    }
    const b = mapInst.getBounds();
    const bounds: [number, number, number, number] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const z = Math.max(3, Math.min(7, Math.floor(mapInst.getZoom())));
    const urls: string[] = [];
    if (framePath) {
      const warmNow = Date.now();
      // v15: viewport regions FIRST (every offset), then the rest — the loop
      // the user is looking at becomes scrub-ready in the first seconds of
      // the pass instead of after the offset-major sweep reaches their area.
      const inB = new Set(regionIdsInBounds(bounds[0], bounds[1], bounds[2], bounds[3]));
      const near = FRAME_REGIONS.filter((r) => inB.has(r.id));
      const far = FRAME_REGIONS.filter((r) => !inB.has(r.id));
      for (const set of [near, far]) {
        for (const f of frames) {
          if (!f.frameOffset) continue;
          for (const r of set) urls.push(frameImageUrl(r.id, f.frameOffset, warmNow));
        }
      }
    } else {
      for (const t of templates) {
        for (const u of computeTilesForBounds(bounds, z, t)) urls.push(u);
      }
    }
    // Frame URLs re-warm every content roll (bucket-busted), tile URLs are
    // stamp-immutable so the session Set skips repeats.
    const todo = framePath
      ? urls.slice(0, 220)
      : urls.filter((u) => !warmedTilesRef.current.has(u)).slice(0, 200);
    if (todo.length === 0) {
      setLoopWarm(null);
      return;
    }
    const abort = new AbortController();
    setLoopWarm({ done: 0, total: todo.length });
    void (async () => {
      let done = 0;
      let next = 0;
      const warmOne = async (u: string): Promise<void> => {
        try {
          // v15: no per-URL caches.match probe (an extra async cache-storage
          // round-trip per URL that doubled pass time; a plain fetch hits the
          // SW/browser cache anyway) and NO priority:'low' (Chromium starves
          // low-priority fetches behind MapLibre's own loads — the warm pass
          // crawled at ~1-2 frames/s; at default priority the server-warm
          // cache answers all 150 in seconds).
          let res: Response | null = null;
          try {
            res = await fetch(u, { signal: abort.signal });
          } catch {
            if (abort.signal.aborted) return;
            // Host without CORS headers — an opaque no-cors fetch still
            // warms the HTTP cache MapLibre reads tiles from.
            try {
              res = await fetch(u, { signal: abort.signal, mode: 'no-cors' });
            } catch {
              res = null;
            }
          }
          if (res && (res.ok || res.type === 'opaque')) {
            try {
              await res.arrayBuffer();
            } catch {
              /* body optional — the response itself warms the cache */
            }
          }
          if (!framePath) warmedTilesRef.current.add(u);
        } catch {
          /* aborted or transient — the normal source path still loads */
        }
      };
      // v14 Wave 8: ~6-wide parallel workers (the serial for…await pass took
      // 10–40 s for ~220 URLs — the loop's first play stuttered through it).
      // Matches the first-paint boost's parallel pattern above.
      const worker = async (): Promise<void> => {
        while (next < todo.length && !abort.signal.aborted) {
          const u = todo[next++];
          await warmOne(u);
          done += 1;
          if (done % 8 === 0 || done === todo.length) setLoopWarm({ done, total: todo.length });
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, todo.length) }, () => worker()));
      setLoopWarm(null);
      // Bound the warmed-set memory (session-lifetime).
      if (warmedTilesRef.current.size > 4000) warmedTilesRef.current.clear();
    })();
    return () => {
      abort.abort();
      setLoopWarm(null);
    };
    // Viewport changes deliberately do NOT re-warm (spec: abort on
    // mode/frame-count change only); framesKey tracks playlist identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapInst, transportTarget, framesKey, satFramesKey, satProduct, mode]);

  // Pause the loop while the tab is hidden (live.md page notes) — and
  // auto-resume on return when it was playing at hide time. A loop the user
  // manually paused before hiding NEVER unpauses behind their back.
  useEffect(() => {
    const onVis = () => {
      const next = visibilityNext(document.hidden, {
        playing: playingRef.current,
        wasPlayingOnHide: wasPlayingOnHideRef.current,
      });
      wasPlayingOnHideRef.current = next.wasPlayingOnHide;
      if (next.playing !== playingRef.current) setPlaying(next.playing);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // ----------------------------------------------------- keyboard shortcuts
  // Live page only (this component unmounts off-route). Ignored while typing
  // in an input/select/textarea/contenteditable or while a modal/sheet is
  // open. Space/arrows stay owned by TransportBar; [ ] step frames here.
  const transportRef = useRef({ target: transportTarget, index: transportIndex, count: transportFrames.length });
  transportRef.current = { target: transportTarget, index: transportIndex, count: transportFrames.length };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLElement) {
        const tag = t.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return;
      }
      // A modal/sheet (location search, explain drawer, mobile layers) owns
      // the keyboard while open.
      if (document.querySelector('[role="dialog"]')) return;
      const step = (dir: -1 | 1) => {
        const { target, index, count } = transportRef.current;
        if (!target || count === 0) return;
        onTransportIndex((index + dir + count) % count);
      };
      switch (e.key) {
        // Top-level modes (v11 Wave 1B) — the same swaps as the mode bar.
        // In dual-pane compare these target the ACTIVE pane (v11 Wave 2A).
        case 'r':
        case 'R':
          onPaneModeKey('radar');
          break;
        case 'm':
        case 'M':
          onPaneModeKey('models');
          break;
        case 's':
        case 'S':
          onPaneModeKey('satellite');
          break;
        case 'o':
        case 'O':
          onPaneModeKey('obs');
          break;
        case 'u':
        case 'U':
          onPaneModeKey('soundings');
          break;
        case 'd':
        case 'D':
          onPaneModeKey('nadocast');
          break;
        case 'v':
        case 'V':
          // Dual-pane compare toggle — desktop ≥1280 only (hidden below).
          if (isWide) onToggleSplit();
          break;
        case 'l':
        case 'L':
          setPanelOpen((v) => !v);
          break;
        case '[':
          step(-1);
          break;
        case ']':
          step(1);
          break;
        case '1':
        case '2':
        case '3':
          // Outlook-day shortcut only acts where outlooks are actually
          // visible (per-mode overlay scoping, v11 Wave 2C).
          if (outlooksVisible(overlaysRef.current)) onDayChange(Number(e.key) as 1 | 2 | 3);
          break;
        case 'n':
        case 'N':
          (activePane === 'right' ? rightMapInst : mapInst)?.easeTo({ bearing: 0, pitch: 0, duration: 300 });
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isWide, mapInst, rightMapInst, activePane, onDayChange, onPaneModeKey, onToggleSplit, onTransportIndex]);

  // ------------------------------------------------- inspect → card stack
  // v14 Wave 7: map clicks produce WeatherFront-style floating CARDS (one
  // per stacked product, paginated) instead of the explain drawer — the
  // generic explainers were removed from default views at the user's
  // direction. The FULL product text (warning/MCD/watch/outlook) opens from
  // each card's ⓘ button in the ProductViewer.
  const [cardStack, setCardStack] = useState<AlertCardModel[] | null>(null);
  const [viewerCard, setViewerCard] = useState<AlertCardModel | null>(null);

  const handleHits = useCallback(
    (hits: MapHit[]) => {
      if (hits.length === 0) {
        setSelection(null);
        setCardStack(null);
        setViewerCard(null);
        stormRef.current = null;
        pushUrl();
        return;
      }

      // Outlook click-to-radar (preserved): zoom to the clicked categorical
      // risk area AND make sure the national composite reflectivity is on.
      const catHit = hits.find((h) => h.kind === 'outlook-cat');
      if (catHit) {
        const bounds = bboxOfGeometry(catHit.geometry);
        if (bounds) setFit({ nonce: Date.now(), bounds, padding: 60 });
        if (!layersRef.current.radar) {
          const nextLayers = { ...layersRef.current, radar: true };
          setLayers(nextLayers);
          layersRef.current = nextLayers;
        }
        if (radarRef.current.kind !== 'national' || radarRef.current.product !== 'n0q') {
          const nextRadar: RadarSource = { kind: 'national', product: 'n0q' };
          setRadarSource(nextRadar);
          radarRef.current = nextRadar;
        }
      }

      // Deep link (spec B9): a selected storm rides the URL as ?storm=<ID>.
      const psHit = hits.find((h) => h.kind === 'probsevere');
      stormRef.current =
        psHit && psHit.properties.ID != null ? String(psHit.properties.ID) : null;

      const cards = alertCardsForHits(hits, day as 1 | 2 | 3);
      if (cards.length === 0) {
        // Nothing card-worthy at the point (e.g. a bare prob fill) — treat
        // like an empty-map click.
        setSelection(null);
        setCardStack(null);
        setViewerCard(null);
        pushUrl();
        return;
      }
      const front = cards[0];
      setSelection({
        hit: { kind: front.kind, properties: front.properties, geometry: front.geometry },
        values: [],
      });
      setCardStack(cards);
      setViewerCard(null);
      pushUrl();
    },
    [pushUrl, day],
  );

  // Paginating the stack moves the amber map highlight to the front card.
  const handleFrontCardChange = useCallback((card: AlertCardModel) => {
    setSelection((sel) =>
      sel
        ? { ...sel, hit: { kind: card.kind, properties: card.properties, geometry: card.geometry } }
        : sel,
    );
  }, []);


  // Restore a ?storm=<ID> deep link once the first ProbSevere snapshot
  // arrives (spec B9). A vanished storm is dropped silently.
  const stormRestoreRef = useRef(initialStorm);
  useEffect(() => {
    const want = stormRestoreRef.current;
    if (!want || !data.psFc) return;
    const f = data.psFc.features.find((ft) => String(ft.properties?.ID ?? '') === want);
    if (!f) return;
    stormRestoreRef.current = null;
    handleHits([
      {
        kind: 'probsevere',
        properties: (f.properties ?? {}) as Record<string, unknown>,
        geometry: f.geometry ?? null,
      },
    ]);
  }, [data.psFc, handleHits]);

  // Per-pane hit wrappers: the shared selection/explain path stays single,
  // but the pane that produced the hit owns the amber map highlight (and the
  // "Zoom" fit target below).
  const handleHitLeft = useCallback(
    (hits: MapHit[]) => {
      setSelectionPane('left');
      handleHits(hits);
    },
    [handleHits],
  );
  const handleHitRight = useCallback(
    (hits: MapHit[]) => {
      setSelectionPane('right');
      handleHits(hits);
    },
    [handleHits],
  );

  // React to saved-location changes while on /live (live.md §7.8): fly to the
  // new location and let the marker follow it; on clear, drop the marker.
  // Initial mount is skipped — the initial view already centers on it.
  const prevSavedRef = useRef(savedLocation);
  useEffect(() => {
    const prev = prevSavedRef.current;
    prevSavedRef.current = savedLocation;
    if (prev === savedLocation) return;
    setGeoMarker(null); // explicit location choice wins over the geolocate pin
    if (savedLocation && mapInst) {
      mapInst.flyTo({ center: [savedLocation.lon, savedLocation.lat], zoom: 7, duration: 1200 });
    }
  }, [savedLocation, mapInst]);

  // ------------------------------------------------------------ map buttons
  const locate = useCallback(() => {
    if (!mapInst || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        mapInst.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 8, duration: 1200 });
        setGeoMarker({ lng: pos.coords.longitude, lat: pos.coords.latitude, name: 'You are here' });
      },
      () => {
        /* denied — no error toast per design.md §7.7 */
      },
      { timeout: 8000 },
    );
  }, [mapInst]);

  // Home marker: geolocate pin wins; otherwise the saved location. No marker
  // for the CONUS fallback (useSavedLocation returns null then).
  const homeMarker = useMemo<HomeMarker | null>(
    () => geoMarker ?? (savedLocation ? { lng: savedLocation.lon, lat: savedLocation.lat, name: savedLocation.name } : null),
    [geoMarker, savedLocation],
  );

  // Probabilistic outlook contours are day-1 products — force them off the
  // map when the Day 2/3 tab is active (the panel disables their toggles).
  // The per-mode layer scoping (Wave 2C/v15) means other modes only see the
  // overlays they opted into.
  const mapLayers = useMemo<LiveLayers>(() => {
    return day === 1 ? effectiveLayers : { ...effectiveLayers, torn: false, hail: false, wind: false };
  }, [effectiveLayers, day]);

  const mapData = useMemo(
    () => ({
      catFc: data.catFc,
      tornFc: data.tornFc,
      hailFc: data.hailFc,
      windFc: data.windFc,
      warningsFc: data.warningsFc,
      watchesFc: data.watchesFc,
      mcdFc: data.mcdFc,
      spsFc: data.spsFc,
      psFc: data.psFc,
      lsrFc: data.lsrFc,
    }),
    [data],
  );

  // SOUNDINGS mode: a station-dot click selects that station's observed
  // RAOB sounding (free-map clicks do nothing — observed soundings only).
  // Opens the sounding drawer on mobile/md — on ≥1280 the panel is docked
  // and already visible. A station switch returns to the latest cycle.
  const onStationSelect = useCallback(
    (id: string) => {
      setSoundingStation(id);
      soundingStationRef.current = id;
      setSoundingValid(null);
      soundingValidRef.current = null;
      pushUrl();
      if (!isWide) setSoundingOpen(true);
    },
    [isWide, pushUrl],
  );
  // Cycle pick inside the sounding panel (00/12Z chips; null = latest).
  const onSoundingValidChange = useCallback(
    (valid: string | null) => {
      setSoundingValid(valid);
      soundingValidRef.current = valid;
      pushUrl();
    },
    [pushUrl],
  );
  const onSoundingStationChange = useCallback(
    (id: string) => {
      setSoundingStation(id);
      soundingStationRef.current = id;
      setSoundingValid(null);
      soundingValidRef.current = null;
      pushUrl();
    },
    [pushUrl],
  );

  // Full-window sounding modal (v12 Wave 3C). Open paths: FULL VIEW button
  // on the sounding drawer/panels, double-click on a station dot, and the
  // &sndview=1 deep link (initial state above).
  const openSndView = useCallback(
    (target: SndViewTarget) => {
      setSndView(target);
      sndViewRef.current = target;
      pushUrl();
    },
    [pushUrl],
  );
  const closeSndView = useCallback(() => {
    setSndView(null);
    sndViewRef.current = null;
    pushUrl();
  }, [pushUrl]);
  const onStationDblClick = useCallback(
    (id: string) => {
      // Same station keeps the panel's picked cycle; a new station starts
      // at its latest.
      const valid = soundingStationRef.current === id ? soundingValidRef.current : null;
      setSoundingStation(id);
      soundingStationRef.current = id;
      setSoundingValid(valid);
      soundingValidRef.current = valid;
      openSndView({ kind: 'raob', station: id, valid });
    },
    [openSndView],
  );
  // FULL VIEW from the panel: the modal opens on exactly the station AND
  // cycle the panel is showing.
  const onOpenFullView = useCallback(
    (view: { station: string | null; valid: string | null }) => {
      openSndView({ kind: 'raob', station: view.station ?? soundingStationRef.current, valid: view.valid });
    },
    [openSndView],
  );

  const layerPanelProps = {
    layers: effectiveLayers,
    onLayersChange: onPanelLayersChange,
    day,
    onDayChange,
    data,
    mode,
    radar: {
      // Freshness = last successful tile contact, not frame valid time —
      // frame times lag by design and would read permanently stale.
      newestFrameAt: radarContactAt ? new Date(radarContactAt) : null,
    },
    loopEnabled,
    onLoopEnabled: setLoopEnabled,
    loopSpan,
    onLoopSpanChange,
    basemap,
    onBasemapChange,
    radarSource,
    onRadarSourceChange,
    l2TiltCuts,
    l2Products: l2Engine.status?.products ?? null,
    l2Tilt,
    onL2TiltChange: setL2Tilt,
    obs: obsProduct,
    onObsChange,
    obsBackdrop,
    onObsBackdrop: setObsBackdrop,
    sat: satSel,
    onSatChange: setSatSel,
    satGlm,
    onSatGlm: setSatGlm,
    satStale,
    satFailed,
    satDropped,
    satFetchedAt: satTimesQ.data?.ok === true ? new Date(satTimesQ.data.fetchedAt) : null,
    model: modelSel,
    onModelChange,
    modelRunToken,
    onModelRunChange,
    modelOpacity,
    onModelOpacity: setModelOpacity,
    modelContactAt: modelContactAt ? new Date(modelContactAt) : null,
    modelFrameFailed,
    labelsVisible,
    onLabelsVisible: setLabelsVisible,
    reducedClutter,
    onReducedClutter: setReducedClutter,
    coverageRings,
    onCoverageRings: setCoverageRings,
    overlays,
    onOverlayChange,
  };

  return (
    // Viewport-bounded instrument layout (v10.5): the page must be exactly
    // viewport-height below the 56px header (h-14, verified in Navbar.tsx —
    // it only shrinks to 48px after a page scroll, which this fix makes
    // impossible) so the absolute-bottom transport can never land below the
    // fold and the page itself never scrolls. Only the panel internals scroll.
    <div className="relative flex h-[calc(100dvh-56px)] min-h-0 flex-1 overflow-hidden">
      {/* Map area */}
      <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mode switcher — docked strip at the top of the map area (≥768px).
            On <768px a fixed rail above the tab bar (rendered below) carries
            the same five buttons. Zero drawer opens at every breakpoint. */}
        <div className="hidden shrink-0 border-b border-line bg-ground-1 px-3 py-1.5 md:block">
          <div className="mx-auto flex max-w-[680px] items-center gap-2">
            <ModeSwitcher mode={mode} onChange={onModeChange} className="flex-1" />
            {/* Dual-pane compare (v11 Wave 2A) — desktop ≥1280 only; hidden
                entirely on smaller breakpoints. LINK (visible while split)
                toggles camera sync; cameras are synced by default. */}
            {isWide && (
              <>
                <button
                  type="button"
                  onClick={onToggleSplit}
                  aria-pressed={splitActive}
                  title="Split compare (v) — two maps, independent modes"
                  className={cn(
                    'h-8 shrink-0 cursor-pointer rounded-chip border px-2.5 font-mono text-[11px] tracking-wide uppercase transition-colors duration-150',
                    splitActive
                      ? 'border-amber bg-amber-dim text-amber'
                      : 'border-transparent text-ink-3 hover:border-line hover:text-ink-2',
                  )}
                >
                  Split
                </button>
                {splitActive && (
                  <button
                    type="button"
                    onClick={onToggleLinked}
                    aria-pressed={panes.linked}
                    title={panes.linked ? 'Cameras synced — click to unlink' : 'Cameras independent — click to sync'}
                    className={cn(
                      'h-8 shrink-0 cursor-pointer rounded-chip border px-2.5 font-mono text-[11px] tracking-wide uppercase transition-colors duration-150',
                      panes.linked
                        ? 'border-amber bg-amber-dim text-amber'
                        : 'border-line text-ink-3 hover:text-ink-2',
                    )}
                  >
                    Link
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {nadocastFull ? (
          /* NADOCAST full-screen viewer — no map, no layers rail, no
             transport. On mobile the fixed mode rail + tab bar overlay the
             bottom, so the viewer pads clear of them. */
          <div
            className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
            style={isMobile ? { paddingBottom: TAB_BAR_H + MODE_RAIL_H } : undefined}
          >
            <NadocastView />
          </div>
        ) : (
        <>
        {/* LEFT pane — the original single map. In single-pane mode this
            wrapper is the full map area (identical layout to pre-split); in
            compare mode it shares the row 50/50 and takes the active-pane
            amber outline when targeted. */}
        <div
          className="relative min-w-0 flex-1 overflow-hidden"
          style={splitActive && activePane === 'left' ? { boxShadow: 'inset 0 0 0 2px var(--accent)' } : undefined}
          onPointerDownCapture={splitActive ? () => dispatchPanes({ type: 'setActive', pane: 'left' }) : undefined}
          data-testid="left-pane"
        >
        <Suspense
          fallback={
            <div className="absolute inset-0 flex items-center justify-center bg-ground-0">
              <p className="font-mono text-[13px] text-ink-3">Loading map…</p>
            </div>
          }
        >
          <LiveMap
            // Latest camera, not the boot view: NADOCAST mode unmounts the
            // map entirely, and remounting must restore where the user was
            // (LiveMap reads this prop only at map init). Mode layers/camera
            // state otherwise persists in the refs above.
            initialView={viewRef.current}
            layers={mapLayers}
            home={homeMarker}
            labelsVisible={labelsVisible}
            reducedClutter={reducedClutter}
            frames={frames}
            loopEnabled={loopEnabled}
            radar={radarSource}
            siteTick={siteTick}
            frameGate={frameGateRef.current}
            l2Tiles={l2Model.tiles}
            l2VolumeTime={l2Engine.status?.time ?? null}
            l2Tilt={l2Tilt}
            l2Frames={l2Loop.readyFrames}
            basemap={basemap}
            onBasemapError={onBasemapError}
            mode={mode}
            obs={obsProduct}
            obsBackdrop={obsBackdrop}
            obsTick={obsTick}
            satProduct={satProduct}
            satFrames={satFrames}
            satGlm={satGlm}
            onSatFrameError={onSatFrameError}
            onStationSelect={onStationSelect}
            onStationDblClick={onStationDblClick}
            model={mode === 'models' && modelSel && !data.modelFailed ? modelSel : null}
            modelFrames={data.modelTimes}
            modelRunToken={data.modelRunToken}
            modelOpacity={modelOpacity}
            data={mapData}
            selectedGeometry={selectionPane === 'left' ? (selection?.hit.geometry ?? null) : null}
            fit={fit}
            onMoveEnd={onMoveEnd}
            onHit={handleHitLeft}
            onSiteSelect={onSiteSelect}
            coverageRings={coverageRings}
            onPressHold={onPressHold}
            onReady={setMapInst}
            onRadarContact={setRadarContactAt}
            onModelContact={onModelContact}
            onModelFrameError={onModelFrameError}
            transportCmd={transportCmdRef}
            transportTick={transportTickRef}
          />
        </Suspense>

        {/* Warnings-feed-down banner (live.md §7) */}
        {data.warningsDown && !bannerDismissed && (
          <div className="absolute inset-x-0 top-0 z-20 flex h-8 items-center justify-center gap-2 bg-[rgba(229,72,77,0.12)] px-3 text-[12px] text-ink-1 backdrop-blur-[4px]">
            <span className="truncate">
              Warning data delayed — last update{' '}
              {data.warningsFetchedAt ? formatUtcTime(data.warningsFetchedAt) : 'unknown'}. Check
              local sources.{' '}
              <Link to="/status" className="text-amber hover:text-amber-hover">
                Status →
              </Link>
            </span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setBannerDismissed(true)}
              className="shrink-0 cursor-pointer text-ink-3 hover:text-ink-1"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* SATELLITE mode: resolution/zoom honesty chip + archive-gap count. */}
        {mode === 'satellite' && (
          <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-center gap-1.5">
            <span className="rounded-chip border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-3 py-1.5 font-mono text-[11px] tracking-wide text-ink-2 shadow-drawer backdrop-blur-[8px]">
              Geostationary ~2 km pixels — zoom capped at 7. Mesoscale sectors scan every 60 s.
            </span>
            {satDropped > 0 && (
              <span
                role="status"
                className="rounded-chip border border-amber/40 bg-amber-dim px-2.5 py-1 font-mono text-[10.5px] tracking-wide text-amber shadow-drawer"
              >
                {satDropped} {satDropped === 1 ? 'frame' : 'frames'} dropped (archive gaps)
              </span>
            )}
          </div>
        )}

        {/* SATELLITE mode: times API down → single latest image, honest chip. */}
        {mode === 'satellite' && satFailed && (
          <div
            role="status"
            style={isMobile ? { bottom: TRANSPORT_BOTTOM_MOBILE } : undefined}
            className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
          >
            SATELLITE TIMES UNAVAILABLE — SHOWING LATEST IMAGE
          </div>
        )}

        {/* SOUNDINGS mode empty-state hint — clears after the first pick. */}
        {mode === 'soundings' && !soundingStation && (
          <div className="pointer-events-none absolute bottom-24 left-1/2 z-10 -translate-x-1/2 md:bottom-16">
            <span className="rounded-chip border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-3 py-1.5 font-mono text-[11px] tracking-wide text-ink-2 shadow-drawer backdrop-blur-[8px]">
              Click a station dot for its observed RAOB sounding.
            </span>
          </div>
        )}

        {/* Top-left: location chip + locate me */}
        <div className="absolute top-3 left-3 z-10 flex gap-2">
          <button
            type="button"
            onClick={openLocationModal}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-3 text-[13px] text-ink-2 shadow-drawer backdrop-blur-[8px] transition-colors duration-150 hover:text-ink-1"
          >
            <Search className="size-3.5" aria-hidden />
            <span className="max-w-[160px] truncate">{savedLocation ? savedLocation.name : 'Search location'}</span>
          </button>
          <button
            type="button"
            onClick={locate}
            aria-label="Locate me"
            title="Locate me"
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] text-ink-2 shadow-drawer backdrop-blur-[8px] transition-colors duration-150 hover:text-ink-1"
          >
            <LocateFixed className="size-4" aria-hidden />
          </button>
        </div>

        {/* Frame clock chip — the active transport frame's valid time, local
            big + UTC small. Below the search box; hidden <640px where the
            transport bar already shows the frame time. */}
        {clockFrame?.date && !nadocastFull && (
          <FrameClockChip
            date={clockFrame.date}
            live={clockLive}
            className="absolute top-14 left-3 z-10 hidden sm:flex"
          />
        )}

        {/* Top-right: layers toggle (below xl) */}
        <div className="absolute top-3 right-3 z-10 flex gap-2">
          {!isWide && (
            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              aria-label="Layers"
              aria-expanded={panelOpen}
              className={cn(
                'hidden size-9 cursor-pointer items-center justify-center rounded-panel border shadow-drawer backdrop-blur-[8px] transition-colors duration-150 md:inline-flex',
                panelOpen
                  ? 'border-amber text-amber'
                  : 'border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] text-ink-2 hover:text-ink-1',
              )}
            >
              <Layers className="size-4" aria-hidden />
            </button>
          )}
        </div>

        {/* WeatherFront-style alert card stack (v14 Wave 7) — one compact
            card per stacked product at the clicked point, paginated. */}
        {cardStack && (
          <Suspense fallback={null}>
            <AlertCardStack
              className="absolute top-14 left-3 z-20"
              cards={cardStack}
              onClose={() => {
                setCardStack(null);
                setViewerCard(null);
                setSelection(null);
              }}
              onOpenViewer={setViewerCard}
              onFrontCardChange={handleFrontCardChange}
            />
          </Suspense>
        )}

        {/* Floating layers card (768–1279) */}
        {!isWide && !isMobile && panelOpen && (
          <div className="absolute top-14 right-3 z-10 h-[min(560px,calc(100%-5rem))] w-[320px] overflow-hidden rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_96%,transparent)] shadow-drawer backdrop-blur-[8px]">
            <LayerPanel {...layerPanelProps} />
          </div>
        )}

        {/* Unified transport (model > national loop). On mobile the fixed
            tab bar covers the bottom of the map — float above it. */}
        {transportTarget && transportFrames.length > 0 && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center md:bottom-4"
            style={isMobile ? { bottom: TRANSPORT_BOTTOM_MOBILE } : undefined}
          >
            <TransportBar
              title={transportTitle}
              frames={transportFrames}
              index={transportIndex}
              playing={playing}
              speed={speed}
              onIndex={onTransportIndex}
              onPlay={onTransportPlay}
              onPause={onTransportPause}
              onSpeed={setSpeed}
              stale={
                transportTarget === 'model'
                  ? data.modelStale
                  : transportTarget === 'satellite'
                    ? satStale
                    : undefined
              }
              warming={
                transportTarget === 'model'
                  ? modelWarming
                  : transportTarget === 'site'
                    ? l2Loop.readyFrames.length < l2Loop.frames.length
                    : loopWarm != null
              }
              warmingText={
                transportTarget === 'site'
                  ? l2Loop.readyFrames.length < l2Loop.frames.length
                    ? `WARMING LOOP… ${l2Loop.readyFrames.length}/${l2Loop.frames.length}`
                    : undefined
                  : transportTarget !== 'model' && loopWarm
                    ? `WARMING LOOP… ${loopWarm.done}/${loopWarm.total}`
                    : undefined
              }
            />
          </div>
        )}

        {/* Site mode: the transport slot is NEVER empty — a static bar with
            a disabled play control (single-site archives aren't published;
            recency indexes are byte-identical copies of the latest scan), an
            honest tile-health status, and a national-loop quick action. */}
        {showSiteChip && radarSource.kind === 'site' && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center md:bottom-4"
            style={isMobile ? { bottom: TRANSPORT_BOTTOM_MOBILE } : undefined}
          >
            <SiteTransportBar
              title={
                l2Active && l2Engine.state === 'ready'
                  ? `${radarSource.site} · ${SITE_PRODUCT_META[radarSource.product].label.toUpperCase()} · UPDRAFT L2 VOL ${
                      l2Engine.status?.time ? formatVolTime(l2Engine.status.time) : '—'
                    }`
                  : `${radarSource.site} · ${SITE_PRODUCT_META[radarSource.product].label.toUpperCase()} · LATEST SCAN ${
                      radarContactAt ? formatUtcTime(radarContactAt) : '—'
                    }`
              }
              state={siteTransportState}
              onDismissStatus={() =>
                setSiteStatusDismissed(
                  `${radarSource.kind === 'site' ? radarSource.site : ''}:${
                    radarSource.kind === 'site' ? radarSource.product : ''
                  }:${siteVerdict}`,
                )
              }
              onViewNational={onViewNationalLoop}
            />
          </div>
        )}

        {/* SRV honesty chip (Wave 3B): when the observed-RAOB storm motion
            is unavailable, SRV is raw velocity — SAY SO, never fake it. When
            the motion IS live, show what was subtracted and where it came
            from (Bunkers RM off the nearest observed RAOB — api/l2/srv.ts). */}
        {l2Active && radarSource.kind === 'site' && radarSource.product === 'srv' && l2Engine.state === 'ready' && (
          <div
            role="status"
            className={`absolute top-10 left-1/2 z-20 -translate-x-1/2 rounded-chip border px-3 py-1 font-mono text-[10.5px] tracking-wide shadow-drawer backdrop-blur-sm ${
              l2Engine.status?.srv?.motion
                ? 'border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] text-ink-2'
                : 'border-amber/40 bg-amber-dim text-amber'
            }`}
          >
            {l2Engine.status?.srv?.motion
              ? `STORM MOTION ${String(l2Engine.status.srv.motion.dir).padStart(3, '0')}°/${l2Engine.status.srv.motion.spdKt}KT · BUNKERS RM FROM NEAREST OBSERVED RAOB`
              : 'SRV = RAW VELOCITY · NO STORM MOTION'}
          </div>
        )}

        {/* Press-and-hold result chip (RADAR mode) — transient 4 s. */}
        {nearestChip && (
          <div
            role="status"
            className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
          >
            NEAREST SITE: {nearestChip}
          </div>
        )}

        {/* Satellite basemap failed → fell back to dark (auto-dismiss 8s). */}
        {satUnavailable && (
          <div
            role="status"
            className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
          >
            SATELLITE BASEMAP UNAVAILABLE — USING DARK
          </div>
        )}

        {/* Model feed failure — honest amber chip, transport stays hidden. */}
        {mode === 'models' && modelSel && data.modelFailed && (
          <div
            role="status"
            style={isMobile ? { bottom: TRANSPORT_BOTTOM_MOBILE } : undefined}
            className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
          >
            MODEL DATA UNAVAILABLE
          </div>
        )}
        {/* Active model frame failed upstream (e.g. RAP precip f00) — the map
            would otherwise read as a silent blank. */}
        {mode === 'models' && modelSel && !data.modelFailed && modelFrameFailed && (
          <div
            role="status"
            style={isMobile ? { bottom: TRANSPORT_BOTTOM_MOBILE } : undefined}
            className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
          >
            THIS FRAME UNAVAILABLE UPSTREAM
          </div>
        )}

        {/* Legend (desktop) — only entries for layers actually visible in
            the current mode (per-mode overlay scoping, Wave 2C). */}
        <Legend
          className="absolute bottom-10 left-3 z-10 hidden md:block"
          radar={radarSource}
          model={modelSel}
          mode={mode}
          obs={obsProduct}
          layers={overlays}
          day={day}
          radarVisible={layers.radar}
        />

        {/* Zoom / compass (bottom-right, above scale bar) */}
        <div className="absolute right-3 bottom-14 z-10 flex flex-col gap-1.5 md:bottom-12">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => mapInst?.zoomIn({ duration: 200 })}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] text-ink-2 shadow-drawer backdrop-blur-[8px] hover:text-ink-1"
          >
            <Plus className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => mapInst?.zoomOut({ duration: 200 })}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] text-ink-2 shadow-drawer backdrop-blur-[8px] hover:text-ink-1"
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Reset north"
            title="Reset north"
            onClick={() => mapInst?.easeTo({ bearing: 0, pitch: 0, duration: 300 })}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] font-mono text-[11px] text-ink-2 shadow-drawer backdrop-blur-[8px] hover:text-ink-1"
          >
            N
          </button>
        </div>

        {/* Mobile layers entry — labeled pill (v10.6: the ghost-icon FAB was
            never found). Sits ~12px above the transport bar via the shared
            overlay metrics above; drops to just above the tab bar when no
            animated source is active. */}
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          aria-label="Open layers"
          style={{
            bottom:
              (transportTarget && transportFrames.length > 0) || showSiteChip
                ? LAYERS_PILL_BOTTOM
                : LAYERS_PILL_BOTTOM_NO_TRANSPORT,
          }}
          className="absolute right-3 z-10 inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-amber/40 bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] px-4 text-amber shadow-drawer backdrop-blur-[8px] transition-colors duration-150 hover:bg-amber-dim md:hidden"
        >
          <Layers className="size-4" aria-hidden />
          <span className="label-caps">Layers</span>
        </button>

        {/* Mobile layer sheet with Layers / Legend tabs (live.md §3–4) */}
        <Drawer open={isMobile && panelOpen} onOpenChange={setPanelOpen}>
          <DrawerContent className="max-h-[60vh] border-line bg-ground-1">
            <DrawerTitle className="sr-only">Map layers and legend</DrawerTitle>
            <div className="flex gap-1 border-b border-line px-4 pt-3 pb-2">
              {(mode === 'soundings' ? (['layers', 'legend', 'sounding'] as const) : (['layers', 'legend'] as const)).map(
                (tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setSheetTab(tab)}
                    aria-pressed={sheetTab === tab}
                    className={cn(
                      'h-8 flex-1 cursor-pointer rounded-chip text-[13px] font-medium capitalize transition-colors duration-150',
                      sheetTab === tab ? 'bg-amber-dim text-amber' : 'text-ink-3 hover:text-ink-2',
                    )}
                  >
                    {tab}
                  </button>
                ),
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {sheetTab === 'sounding' && mode === 'soundings' ? (
                <SoundingsPanel
                  station={soundingStation}
                  onStationChange={onSoundingStationChange}
                  valid={soundingValid}
                  onValidChange={onSoundingValidChange}
                  onOpenFullView={onOpenFullView}
                />
              ) : sheetTab === 'legend' ? (
                <div className="p-4">
                  <LegendContent
                    radar={radarSource}
                    model={modelSel}
                    mode={mode}
                    obs={obsProduct}
                    layers={overlays}
                    day={day}
                    radarVisible={layers.radar}
                  />
                </div>
              ) : (
                <LayerPanel {...layerPanelProps} />
              )}
            </div>
          </DrawerContent>
        </Drawer>

        {/* Sounding drawer (mobile + md) — opened by station-dot clicks in
            SOUNDINGS mode. On ≥1280 the panel is docked in the aside. */}
        <Drawer open={!isWide && soundingOpen} onOpenChange={setSoundingOpen}>
          <DrawerContent className="max-h-[72vh] border-line bg-ground-1">
            <DrawerTitle className="sr-only">Observed sounding</DrawerTitle>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <SoundingsPanel
                station={soundingStation}
                onStationChange={onSoundingStationChange}
                valid={soundingValid}
                onValidChange={onSoundingValidChange}
                onOpenFullView={onOpenFullView}
              />
            </div>
          </DrawerContent>
        </Drawer>

        </div>

        {/* RIGHT pane — dual-pane compare (≥1280 only). A second instance of
            the live-state shape: own mode (mini picker), own transport slot,
            own layers; the docked panel edits it while it's active. */}
        {splitActive && (
          <ComparePane
            mode={panes.rightMode}
            onModeChange={onRightModeChange}
            active={activePane === 'right'}
            onActivate={() => dispatchPanes({ type: 'setActive', pane: 'right' })}
            initialView={viewRef.current}
            basemap={basemap}
            onBasemapChange={onBasemapChange}
            onBasemapError={onBasemapError}
            labelsVisible={labelsVisible}
            onLabelsVisible={setLabelsVisible}
            reducedClutter={reducedClutter}
            onReducedClutter={setReducedClutter}
            onHit={handleHitRight}
            selectedGeometry={selectionPane === 'right' ? (selection?.hit.geometry ?? null) : null}
            onMapReady={setRightMapInst}
            onPanelProps={setRightPanel}
            onOpenSndView={openSndView}
          />
        )}
        </>
        )}

        {/* Mobile mode rail — fixed horizontal bar above the tab bar; the
            same buttons as the docked desktop strip. Shared across modes so
            the NADOCAST full-screen viewer keeps a way to switch modes. */}
        <div
          className="absolute inset-x-0 z-20 border-t border-line bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] px-2 py-1 backdrop-blur-[8px] md:hidden"
          style={{ bottom: TAB_BAR_H }}
        >
          <ModeSwitcher mode={mode} onChange={onModeChange} />
        </div>
      </div>
      </div>

      {/* Docked layers panel ≥1280 (live.md §3) — bounded to the row height
          with internal-only scrolling (see the root layout note above). In
          SOUNDINGS mode the sounding panel owns the prime slot. NADOCAST is
          a full-screen viewer — the layers rail never appears in that mode
          (its stored per-mode layer prefs stay harmless). */}
      {isWide && !nadocastFull && (
        <aside className="flex h-full min-h-0 w-[400px] shrink-0 flex-col overflow-hidden border-l border-line bg-ground-1">
          {activePane === 'right' && rightPanel ? (
            // Dual-pane compare: the panel edits the ACTIVE pane. Same
            // layout contract as the left pane (soundings owns the prime
            // slot in SOUNDINGS mode).
            rightPanel.mode === 'soundings' ? (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  <SoundingsPanel {...rightPanel.soundingsProps} />
                </div>
                <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-line">
                  <LayerPanel {...rightPanel.layerPanelProps} />
                </div>
              </>
            ) : (
              // Right pane in a non-soundings mode: its layer panel only —
              // the OBSERVED SOUNDING card stays SOUNDINGS-mode-only (2C).
              <div className="min-h-0 flex-1 overflow-y-auto">
                <LayerPanel {...rightPanel.layerPanelProps} />
              </div>
            )
          ) : mode === 'soundings' ? (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <SoundingsPanel
                  station={soundingStation}
                  onStationChange={onSoundingStationChange}
                  valid={soundingValid}
                  onValidChange={onSoundingValidChange}
                  onOpenFullView={onOpenFullView}
                />
              </div>
              <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-line">
                <LayerPanel {...layerPanelProps} />
              </div>
            </>
          ) : (
            // OBSERVED SOUNDING is SOUNDINGS-mode only (Wave 2C) — every
            // other mode's aside is just its own layer panel.
            <div className="min-h-0 flex-1 overflow-y-auto">
              <LayerPanel {...layerPanelProps} />
            </div>
          )}
        </aside>
      )}

      {/* Full-window observed sounding (v12 Wave 3C) — SHARPpy primary,
          native Skew-T fallback. */}
      <SoundingModal target={sndView} onClose={closeSndView} />

      {/* Full product text modal (v14 Wave 7) — the ⓘ from any alert card:
          real SPC/NWS graphic + complete raw text, never an explainer. */}
      <ProductViewer card={viewerCard} onClose={() => setViewerCard(null)} />
    </div>
  );
}
