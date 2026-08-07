// LiveMap — MapLibre GL canvas for /live. maplibre-gl + its CSS are dynamically
// imported so the main bundle stays clean (route-level code-split per
// design.md §5). All overlay data arrives as GeoJSON sources (never DOM
// markers); radar is a stack of raster tile sources cross-faded by opacity.

import { useEffect, useRef, useState } from 'react';
import type { FeatureCollection, Geometry } from 'geojson';
import type { Map as MLMap, AttributionControl, LngLat, Point } from 'maplibre-gl';
import { radarTileUrl, SPC_CAT_COLORS, SPC_CAT_DN, THREAT } from '@/lib/map-utils';
import type { RadarFrame } from '@/lib/map-utils';
import { NEXRAD_SITES } from '@/lib/nexrad-sites';
import { nationalTileUrl, serializeRadar, siteById, siteTileUrl } from '@/lib/radar';
import type { RadarSource } from '@/lib/radar';
import type { LiveLayers } from './useLiveData';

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
  | 'outlook-cat'
  | 'outlook-torn'
  | 'outlook-hail'
  | 'outlook-wind';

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
  psFc: FeatureCollection | null;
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
  radarActive: number;
  /** Which radar product/site is on the map (drives the raster source). */
  radar: RadarSource;
  /** Bumps every 2 min in site mode to re-key the `-0` latest-scan source. */
  siteTick: number;
  data: LiveMapData;
  selectedGeometry: Geometry | null;
  fit: { nonce: number; bounds: [number, number, number, number] } | null;
  onMoveEnd: (view: { lng: number; lat: number; zoom: number }) => void;
  onHit: (hit: MapHit | null) => void;
  /** Click on a radar site dot → select that site (switches to site mode). */
  onSiteSelect: (id4: string) => void;
  onReady: (map: MLMap | null) => void;
  /** Fires when radar tiles actually finish loading — drives the IEM
   * freshness chip (contact time, not frame valid time). */
  onRadarContact: (t: number) => void;
}

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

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
const BASEMAP_TILES = 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';

const SRC = {
  cat: 'ud-outlook-cat',
  torn: 'ud-outlook-torn',
  hail: 'ud-outlook-hail',
  wind: 'ud-outlook-wind',
  watches: 'ud-watches',
  warnings: 'ud-warnings',
  mcd: 'ud-mcd',
  ps: 'ud-ps',
  sites: 'ud-sites',
  siteHover: 'ud-site-hover',
  siteSel: 'ud-site',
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
  mcdFill: 'ud-mcd-fill',
  mcdLine: 'ud-mcd-line',
  mcdLabel: 'ud-mcd-label',
  warnFill: 'ud-warnings-fill',
  warnLine: 'ud-warnings-line',
  warnZoneLine: 'ud-warnings-zone-line',
  psFill: 'ud-ps-fill',
  psLine: 'ud-ps-line',
  psPoints: 'ud-ps-points',
  psTrend: 'ud-ps-trend',
  psLabels: 'ud-ps-labels',
  siteDots: 'ud-sites-dots',
  siteHoverDot: 'ud-sites-hover',
  siteSelGlow: 'ud-site-glow',
  siteSelDot: 'ud-site-dot',
  siteSelLabel: 'ud-site-label',
  selectedLine: 'ud-selected-line',
  homeGlow: 'ud-home-glow',
  homeRing: 'ud-home-ring',
  homeDot: 'ud-home-dot',
  homeLabel: 'ud-home-label',
} as const;

/** Inspect priority: topmost/most-specific first. */
const INSPECT_ORDER: Array<[string, MapHitKind]> = [
  [LYR.psPoints, 'probsevere'],
  [LYR.psFill, 'probsevere'],
  [LYR.warnFill, 'warning'],
  [LYR.watchFill, 'watch'],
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

/** Watches read differently from warnings: same hues, dashed outline + 8%
 * fill vs solid + 18% fill (live.md §2). Tornado red #E5484D, severe amber
 * #F2A93B. */
function eventColorExpr(): unknown {
  return [
    'match',
    ['coalesce', ['get', 'event'], ''],
    'Tornado Warning',
    THREAT.tornado,
    'Tornado Watch',
    THREAT.tornado,
    'Severe Thunderstorm Warning',
    THREAT.severe,
    'Severe Thunderstorm Watch',
    THREAT.severe,
    THREAT.severe,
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

export default function LiveMap(props: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MLMap | null>(null);
  const mlRef = useRef<MaplibreModule | null>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [readout, setReadout] = useState<CoordReadout | null>(null);
  const [basemapDown, setBasemapDown] = useState(false);
  // Dynamic per-layer attribution (spec C6) — rebuilt when the credit line
  // changes; basemap credit comes from the basemap source itself.
  const attributionRef = useRef<{ ctrl: AttributionControl; text: string } | null>(null);

  // Latest-props refs for map event handlers (attached once).
  const propsRef = useRef(props);
  propsRef.current = props;
  const radarIdsRef = useRef<{ layers: string[]; sources: string[] }>({ layers: [], sources: [] });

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
      // Attribution control is added by the dynamic-attribution effect once
      // the map reports ready (it needs the live layer state).
      map.addControl(new m.ScaleControl({ maxWidth: 96, unit: 'imperial' }), 'bottom-right');

      map.on('load', () => {
        if (cancelled || !map) return;
        setupStyle(m, map);
        addBasemap(map);
        setLoaded(true);
        // Fade the stack in layer-by-layer, bottom-up (live.md §1 entrance).
        setReady(true);
        propsRef.current.onReady(map);
      });

      // Basemap health: a handful of sustained tile errors from the basemap
      // source means the host is unreachable — surface the degraded state.
      // Data overlays (NWS/SPC/IEM/proxy) are unaffected and keep rendering.
      let basemapErrors = 0;
      map.on('error', (e) => {
        const srcId = (e as { sourceId?: string }).sourceId;
        if (srcId === BASEMAP_ID) {
          basemapErrors += 1;
          if (basemapErrors >= 4) setBasemapDown(true);
        }
      });

      map.on('moveend', () => {
        if (!map) return;
        const c = map.getCenter();
        propsRef.current.onMoveEnd({ lng: c.lng, lat: c.lat, zoom: map.getZoom() });
      });

      // Radar contact tracking: report when radar tiles actually load so the
      // IEM freshness chip reflects last successful contact (throttled).
      // sourceDataType 'content' = an actual tile payload arrived; 'metadata'
      // is just the source descriptor. (isSourceLoaded is unreliable here —
      // it can stay false while tiles stream in during animation.)
      let lastRadarContact = 0;
      map.on('sourcedata', (e) => {
        const ev = e as { sourceId?: string; sourceDataType?: string };
        const srcId = ev.sourceId ?? '';
        if (!srcId.startsWith('ud-radar-src-')) return;
        if (ev.sourceDataType === 'metadata') return;
        const now = Date.now();
        if (now - lastRadarContact < 5000) return;
        lastRadarContact = now;
        propsRef.current.onRadarContact(now);
      });

      // Radar site dots take click priority — clicking one selects that site
      // (switches the radar layer to site mode) rather than opening inspect.
      const siteHit = (point: Point): string | null => {
        if (!map || !map.getLayer(LYR.siteDots)) return null;
        const feats = map.queryRenderedFeatures(point, { layers: [LYR.siteDots] });
        const id = feats[0]?.properties?.id4;
        return typeof id === 'string' ? id : null;
      };

      map.on('click', (e) => {
        if (!map) return;
        const siteId = siteHit(e.point);
        if (siteId) {
          propsRef.current.onSiteSelect(siteId);
          return;
        }
        const layerIds = INSPECT_ORDER.map(([id]) => id).filter((id) => map!.getLayer(id));
        const feats = layerIds.length ? map.queryRenderedFeatures(e.point, { layers: layerIds }) : [];
        for (const [id, kind] of INSPECT_ORDER) {
          const f = feats.find((ft) => ft.layer.id === id);
          if (f) {
            propsRef.current.onHit({
              kind,
              properties: (f.properties ?? {}) as Record<string, unknown>,
              geometry: (f.geometry as Geometry | null) ?? null,
            });
            return;
          }
        }
        propsRef.current.onHit(null);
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
        map.getCanvas().style.cursor = feats.length || siteId ? 'pointer' : '';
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
      map.on('touchstart', (e) => {
        clearPress();
        if (e.points.length === 1) {
          const point = e.point;
          const lngLat = e.lngLat;
          pressTimer = window.setTimeout(() => showReadout(point, lngLat), 600);
        }
      });
      map.on('touchmove', clearPress);
      map.on('touchend', clearPress);
      map.on('touchcancel', clearPress);
      map.on('movestart', clearPress);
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

  // ------------------------------------------------------ radar raster stack
  // National USCOMP n0q = animated 12-frame loop (frame stack cross-faded by
  // opacity). Every other national product (EET, MRMS Q2) and every
  // single-site RIDGE product is ONE static "latest" raster source — the
  // siteTick re-key every 2 min pulls fresh `-0` tiles (same trick as the
  // composite's rolling stamp).
  const isLoop = props.radar.kind === 'national' && props.radar.product === 'n0q';
  const framesKey = isLoop ? props.frames.map((f) => f.stamp).join(',') : '';
  const radarKey = `${serializeRadar(props.radar)}|${isLoop ? framesKey : props.radar.kind === 'site' ? props.siteTick : 0}`;
  useEffect(() => {
    const map = mapRef.current;
    const m = mlRef.current;
    if (!ready || !map || !m) return;
    const radar = propsRef.current.radar;
    const loop = radar.kind === 'national' && radar.product === 'n0q';
    // Rebuild the raster source(s) when the product/site/frame list changes.
    for (const id of radarIdsRef.current.layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of radarIdsRef.current.sources) if (map.getSource(id)) map.removeSource(id);
    const layers: string[] = [];
    const sources: string[] = [];
    // Stack order (live.md §2): outlook contours at the bottom, radar above
    // them, then watches/warnings/ProbSevere on top.
    const before = map.getLayer(LYR.tornFill) ? LYR.tornFill : undefined;
    const addRaster = (lyrId: string, srcId: string, tileUrl: string) => {
      // No source-level attribution here: radar credit is folded into the
      // dynamic per-layer attribution control (spec C6), which only credits
      // IEM while the radar layer is actually visible.
      map.addSource(srcId, { type: 'raster', tiles: [tileUrl], tileSize: 256 });
      map.addLayer(
        {
          id: lyrId,
          type: 'raster',
          source: srcId,
          paint: { 'raster-opacity': 0, 'raster-fade-duration': 200, 'raster-opacity-transition': { duration: 200 } },
        },
        before,
      );
      layers.push(lyrId);
      sources.push(srcId);
    };
    if (loop) {
      propsRef.current.frames.forEach((fr, i) => {
        addRaster(`ud-radar-${i}`, `ud-radar-src-${i}`, radarTileUrl(fr.stamp));
      });
    } else if (radar.kind === 'national') {
      addRaster('ud-radar-single', 'ud-radar-src-single', nationalTileUrl(radar.product));
    } else {
      addRaster('ud-radar-single', 'ud-radar-src-single', siteTileUrl(radar.site, radar.product));
    }
    radarIdsRef.current = { layers, sources };
    applyRadarOpacity(map, propsRef.current.layers, propsRef.current.radarActive, layers.length);
  }, [ready, radarKey]);

  // Radar animation frame / toggle / opacity.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    applyRadarOpacity(map, props.layers, props.radarActive, radarIdsRef.current.layers.length);
  }, [ready, props.layers, props.radarActive, props.frames.length, radarKey]);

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
    setSourceData(map, SRC.ps, props.data.psFc ?? EMPTY_FC);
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
      map.flyTo({ center: [site.lon, site.lat], zoom: 6.5, duration: 1200 });
    } else if (!site) {
      lastSiteRef.current = null;
    }
  }, [ready, props.radar]);

  // Layer visibility toggles (cross-fade via paint transitions set at add time).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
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
    set(LYR.mcdFill, props.layers.mcd);
    set(LYR.mcdLine, props.layers.mcd);
    set(LYR.mcdLabel, props.layers.mcd);
    set(LYR.warnFill, props.layers.warnings);
    set(LYR.warnLine, props.layers.warnings);
    set(LYR.warnZoneLine, props.layers.warnings);
    set(LYR.psFill, props.layers.probsevere);
    set(LYR.psLine, props.layers.probsevere);
    set(LYR.psPoints, props.layers.probsevere);
    set(LYR.psTrend, props.layers.probsevere);
    set(LYR.psLabels, props.layers.probsevere);
  }, [ready, props.layers]);

  // Dynamic per-layer attribution (spec C6): basemap credit comes from the
  // basemap source attribution automatically; this single compact line adds
  // credit only for data layers that are actually visible.
  useEffect(() => {
    const map = mapRef.current;
    const m = mlRef.current;
    if (!ready || !map || !m) return;
    const parts: string[] = [];
    if (props.layers.cat || props.layers.torn || props.layers.hail || props.layers.wind || props.layers.watches || props.layers.mcd) {
      parts.push('Outlooks/Watches/MCDs: SPC');
    }
    if (props.layers.warnings) parts.push('Alerts: NWS');
    if (props.layers.probsevere) parts.push('ProbSevere: NOAA/MRMS');
    if (props.layers.radar) parts.push('Radar: NOAA NEXRAD via IEM');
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
  }, [ready, props.layers]);

  // Basemap labels on/off (Display settings).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const layer of map.getStyle().layers) {
      if (layer.type === 'symbol' && !layer.id.startsWith('ud-')) {
        map.setLayoutProperty(layer.id, 'visibility', props.labelsVisible ? 'visible' : 'none');
      }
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
      { padding: 64, maxZoom: 9, duration: 1200 },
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
      {basemapDown && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-line bg-ground-2/90 px-3 py-1.5 font-mono text-[11px] text-ink-2 shadow-drawer backdrop-blur-sm"
        >
          Basemap tiles unavailable — radar, outlooks & warnings still live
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

// ------------------------------------------------------------ map helpers

function setSourceData(map: MLMap, id: string, data: FeatureCollection) {
  const src = map.getSource(id) as { setData?: (d: FeatureCollection) => void } | undefined;
  src?.setData?.(data);
}

function applyRadarOpacity(map: MLMap, layers: LiveLayers, active: number, count: number) {
  const ids = radarLayerIds(map, count);
  // Single static source (non-loop products / single-site): full opacity.
  if (ids.length === 1) {
    map.setPaintProperty(ids[0], 'raster-opacity', layers.radar ? layers.radarOpacity : 0);
    return;
  }
  const prev = count > 0 ? (active - 1 + count) % count : -1;
  for (let i = 0; i < count; i++) {
    const id = `ud-radar-${i}`;
    if (!map.getLayer(id)) continue;
    let opacity = 0;
    if (layers.radar) {
      if (i === active) opacity = layers.radarOpacity;
      else if (i === prev) opacity = layers.radarOpacity * 0.35; // frame cross-fade
    }
    map.setPaintProperty(id, 'raster-opacity', opacity);
  }
}

/** Live radar raster layer ids, in stack order. */
function radarLayerIds(map: MLMap, count: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = `ud-radar-${i}`;
    if (map.getLayer(id)) ids.push(id);
  }
  if (map.getLayer('ud-radar-single')) ids.push('ud-radar-single');
  return ids;
}

/** Best-effort CARTO dark raster basemap, inserted beneath the data stack.
 * Any failure here is survivable: the flat dark ground remains and every
 * data overlay still renders. */
function addBasemap(map: MLMap) {
  try {
    map.addSource(BASEMAP_ID, {
      type: 'raster',
      tiles: [BASEMAP_TILES],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap contributors © CARTO',
    });
    map.addLayer(
      {
        id: BASEMAP_ID,
        type: 'raster',
        source: BASEMAP_ID,
        paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 },
      },
      LYR.catFill, // below the entire data stack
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
        // Pixel-faithful 0.35 at national zoom, easing off when zoomed in so
        // city-level context (radar, roads, warnings) stays readable.
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.35, 6, 0.28, 9, 0.18] as never,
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
      paint: { 'line-color': catColorExpr() as never, 'line-width': 2.25, 'line-opacity-transition': { duration: 200 } },
    },
    beforeId,
  );

  const probLayers: Array<[keyof typeof SRC & ('torn' | 'hail' | 'wind'), string, string, string]> = [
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
        // Upstream SPC prob geojson carries official fill/stroke; the stroke is
        // dark by design (print product), so the line prefers the brighter
        // fill hue to stay readable on the dark basemap.
        paint: {
          'fill-color': ['coalesce', ['get', 'fill'], fallback] as never,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.25, 6, 0.2, 9, 0.13] as never,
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
        paint: {
          'line-color': ['coalesce', ['get', 'fill'], ['get', 'stroke'], fallback] as never,
          'line-width': 2,
        },
      },
      beforeId,
    );
  }

  // Watches — 8% fill + 2px dashed outline.
  map.addSource(SRC.watches, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.watchFill,
      type: 'fill',
      source: SRC.watches,
      paint: { 'fill-color': eventColorExpr() as never, 'fill-opacity': 0.08 },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: LYR.watchLine,
      type: 'line',
      source: SRC.watches,
      paint: { 'line-color': eventColorExpr() as never, 'line-width': 2, 'line-dasharray': [2, 1.5] },
    },
    beforeId,
  );

  // SPC Mesoscale Discussions — amber fill 12% + 2px dashed amber outline +
  // centered MD-number label. Empty FC is the normal state.
  map.addSource(SRC.mcd, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.mcdFill,
      type: 'fill',
      source: SRC.mcd,
      paint: { 'fill-color': THREAT.accent, 'fill-opacity': 0.12, 'fill-opacity-transition': { duration: 200 } },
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

  // NWS warning polygons — event-colored fill + stroke (live.md §2 #4).
  // Storm-based polygons: 35% fill + solid 2.25px stroke (dasharray is not
  // data-driven, so zone-joined polygons get their own dashed line layer at
  // 18% fill via the data-driven opacity below).
  map.addSource(SRC.warnings, { type: 'geojson', data: EMPTY_FC });
  map.addLayer(
    {
      id: LYR.warnFill,
      type: 'fill',
      source: SRC.warnings,
      paint: {
        'fill-color': warningColorExpr() as never,
        'fill-opacity': ['case', ['==', ['get', 'zoneJoined'], true], 0.18, 0.35] as never,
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
      paint: { 'line-color': warningColorExpr() as never, 'line-width': 2.25 },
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
}
