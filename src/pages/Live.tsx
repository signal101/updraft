// Live — full-screen severe-weather instrument (live.md). MapLibre is lazy
// loaded on this route only. URL-synced view + layer state (/live?z&lat&lon
// &layers=…) so analysts can share exact views.

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Map as MLMap } from 'maplibre-gl';
import {
  Crosshair,
  ExternalLink,
  Info,
  Layers,
  Link2,
  LocateFixed,
  Minus,
  Pause,
  Play,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { useExplain } from '@/components/ExplainDrawer';
import type { ExplainRequest } from '@/components/ExplainDrawer';
import { getFieldHook } from '@/data/teaching-hooks';
import { useLocationModal } from '@/components/LocationModal';
import { useSavedLocation } from '@/hooks/useSavedLocation';
import { CADENCE } from '@/lib/freshness';
import { formatUtcTime } from '@/lib/format';
import {
  CONUS_VIEW,
  bboxOfGeometry,
  buildLiveUrl,
  computeRadarFrames,
  parseLiveUrl,
} from '@/lib/map-utils';
import type { Bbox, RadarFrame } from '@/lib/map-utils';
import { DEFAULT_RADAR, parseRadar, radarProductMeta, serializeRadar } from '@/lib/radar';
import type { RadarSource } from '@/lib/radar';
import { cn } from '@/lib/utils';
import { useLiveData, layersFromSlugs, layersToSlugs } from '@/components/live/useLiveData';
import type { LiveLayers } from '@/components/live/useLiveData';
import LayerPanel from '@/components/live/LayerPanel';
import SoundingsPanel from '@/components/live/SoundingsPanel';
import Legend, { LegendContent } from '@/components/live/Legend';
import AlertBar from '@/components/live/AlertBar';
import type { HomeMarker, MapHit } from '@/components/live/LiveMap';

const LiveMap = lazy(() => import('@/components/live/LiveMap'));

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

/** SPC ISSUE/VALID arrive as "YYYYMMDDHHMM" strings — normalize to ISO. */
function parseSpcTime(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(v.trim());
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`;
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
  const { openExplain, closeExplain } = useExplain();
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

  const [layers, setLayers] = useState<LiveLayers>(
    () => layersFromSlugs(parseLiveUrl(window.location.search)?.layers ?? null),
  );
  // Outlook day tab (spec B3) + deep-link params (spec B9), all URL-restored.
  const [day, setDay] = useState<1 | 2 | 3>(() => parseLiveUrl(window.location.search)?.day ?? 1);
  // Radar source (national product / single site + product) — URL-restored
  // via ?radar= (same pattern as ?day=).
  const [radarSource, setRadarSource] = useState<RadarSource>(
    () => parseRadar(new URLSearchParams(window.location.search).get('radar')) ?? DEFAULT_RADAR,
  );
  const [initialStorm] = useState(() => parseLiveUrl(window.location.search)?.storm ?? null);
  const [initialFrameStamp] = useState(() => parseLiveUrl(window.location.search)?.t ?? null);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [reducedClutter, setReducedClutter] = useState(false);

  // Radar loop state. prefers-reduced-motion → start paused (design.md §9).
  // A `t` deep link restores the frame by stamp and starts paused — the link
  // points at one specific scan, not the live loop.
  const [frames, setFrames] = useState<RadarFrame[]>(() => computeRadarFrames());
  const [radarActive, setRadarActive] = useState(() => {
    const fr = computeRadarFrames();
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

  const [selection, setSelection] = useState<Selection | null>(null);
  const [fit, setFit] = useState<{ nonce: number; bounds: Bbox } | null>(null);
  const [mapInst, setMapInst] = useState<MLMap | null>(null);
  // Geolocate pin — the home marker normally tracks the saved location; a
  // locate-me fix overrides it until the location is set/cleared again.
  const [geoMarker, setGeoMarker] = useState<HomeMarker | null>(null);
  // Last time radar tiles actually finished loading (drives the IEM chip).
  const [radarContactAt, setRadarContactAt] = useState<number | null>(null);
  const [panelOpen, setPanelOpen] = useState(false); // floating (768–1279) / sheet (<768)
  const [sheetTab, setSheetTab] = useState<'layers' | 'legend' | 'sounding'>('layers');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [quietVisible, setQuietVisible] = useState(false);
  const quietShownRef = useRef(false);

  const data = useLiveData(layers, day);

  // ----------------------------------------------------------- URL syncing
  const viewRef = useRef(initialView);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const dayRef = useRef(day);
  dayRef.current = day;
  const radarRef = useRef(radarSource);
  radarRef.current = radarSource;
  // Deep-link extras (spec B9): selected storm ID + active radar frame stamp.
  const stormRef = useRef<string | null>(initialStorm);
  const frameStampRef = useRef<string | null>(null);
  const urlTimerRef = useRef<number | undefined>(undefined);
  const pushUrl = useCallback(() => {
    window.clearTimeout(urlTimerRef.current);
    urlTimerRef.current = window.setTimeout(() => {
      navigate(
        buildLiveUrl(viewRef.current, layersToSlugs(layersRef.current), {
          storm: stormRef.current,
          t: frameStampRef.current,
          day: dayRef.current,
          radar: serializeRadar(radarRef.current),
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
  // Click on a radar site dot → switch to that site (keep the current site
  // product when already in site mode, else default N0Q reflectivity).
  const onSiteSelect = useCallback(
    (id4: string) => {
      const cur = radarRef.current;
      onRadarSourceChange({
        kind: 'site',
        site: id4,
        product: cur.kind === 'site' ? cur.product : 'N0Q',
      });
    },
    [onRadarSourceChange],
  );

  // Single-site `-0` tiles are "latest scan" — re-key the raster source every
  // 2 min so fresh scans flow in (same trick as the composite's stamp roll).
  const [siteTick, setSiteTick] = useState(0);
  useEffect(() => {
    if (radarSource.kind !== 'site') return;
    const id = window.setInterval(() => setSiteTick((t) => t + 1), 120_000);
    return () => window.clearInterval(id);
  }, [radarSource.kind]);

  // Keep the deep-link radar stamp pointed at the active frame; only user
  // scrubs push the URL (the playing loop would churn it every frame).
  useEffect(() => {
    frameStampRef.current = frames[radarActive]?.stamp ?? null;
  }, [frames, radarActive]);

  // ------------------------------------------------------------ radar loop
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setRadarActive((a) => (a + 1) % frames.length), 500 / speed);
    return () => window.clearInterval(id);
  }, [playing, speed, frames.length]);

  // Roll the frame list forward every minute (new 5-min boundary).
  useEffect(() => {
    const id = window.setInterval(() => {
      setFrames((prev) => {
        const next = computeRadarFrames();
        return next[next.length - 1].stamp !== prev[prev.length - 1].stamp ? next : prev;
      });
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Pause the loop when the tab is hidden (live.md page notes).
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const onRadarChange = useCallback(
    (patch: Partial<{ playing: boolean; speed: number; active: number }>) => {
      if (patch.playing !== undefined) setPlaying(patch.playing);
      if (patch.speed !== undefined) setSpeed(patch.speed);
      if (patch.active !== undefined) {
        setRadarActive(patch.active);
        setPlaying(false);
        pushUrl(); // scrubbed frame → t deep link
      }
    },
    [pushUrl],
  );

  // ------------------------------------------------------- inspect → explain
  const handleHit = useCallback(
    (hit: MapHit | null) => {
      if (!hit) {
        setSelection(null);
        stormRef.current = null;
        pushUrl();
        closeExplain();
        return;
      }
      const p = hit.properties;
      let req: ExplainRequest;
      let values: SelectionValue[] = [];
      let link: Selection['link'];

      if (hit.kind === 'probsevere') {
        const pt = typeof p.__pt === 'number' ? Math.round(p.__pt) : null;
        req = {
          hookId: 'probsevere.probtor',
          contextLabel: `STORM OBJECT${pt != null ? ` · P(TOR) ${pt}%` : ''}`,
          issuedAt: data.psFetchedAt,
          sourceLabel: 'PS',
          lastOk: data.psFetchedAt,
          cadenceSec: CADENCE.probSevere,
        };
        // Each row carries its ProbSevere property name so the readout can
        // offer a per-field ⓘ chip (spec A4 → getFieldHook).
        const rows: Array<[string, unknown, string]> = [
          ['P(TOR)', p.ProbTor, 'ProbTor'],
          ['P(SEVERE)', p.ProbSevere, 'ProbSevere'],
          ['P(HAIL)', p.ProbHail, 'ProbHail'],
          ['P(WIND)', p.ProbWind, 'ProbWind'],
          ['MESH (in)', p.MESH, 'MESH'],
          ['VIL', p.VIL, 'VIL'],
          ['MLCAPE (J/kg)', p.MLCAPE, 'MLCAPE'],
          ['EBSHEAR (kt)', p.EBSHEAR, 'EBSHEAR'],
          ['SRH01 (m²/s²)', p.SRH01, 'SRH01KM'],
          ['ID', p.ID, 'ID'],
        ];
        values = rows
          .filter(([, v]) => v != null && String(v) !== 'N/A' && String(v) !== '')
          .map(([k, v, field]) => ({ k, v: String(v), field }));
        // Trend line (spec B4): "ProbTor 18% ▲ (+6 in ~2 min)".
        const dTor = typeof p.__dTor === 'number' ? p.__dTor : null;
        const trend = typeof p.__trend === 'string' ? p.__trend : null;
        if (dTor != null && (trend === 'up' || trend === 'down' || trend === 'flat')) {
          const glyph = trend === 'up' ? '▲' : trend === 'down' ? '▼' : '→';
          const sign = dTor > 0 ? '+' : '';
          values.push({
            k: 'TREND',
            v: `ProbTor ${pt != null ? `${pt}% ` : ''}${glyph} (${sign}${dTor} in ~2 min)`,
          });
        }
      } else if (hit.kind === 'watch') {
        // SPC watch parallelogram (ActiveWW.kmz feed): WW number, type, and
        // the SPC watch page as an external link (spec C/watch polygons).
        const event = String(p.event ?? 'Watch');
        const wwRaw = p.wwnum;
        const ww =
          typeof wwRaw === 'number' && Number.isFinite(wwRaw)
            ? wwRaw
            : typeof wwRaw === 'string' && Number.isFinite(Number(wwRaw))
              ? Number(wwRaw)
              : null;
        const url = typeof p.url === 'string' ? p.url : null;
        req = {
          hookId: 'watch.counties',
          contextLabel: `${event.toUpperCase()}${ww != null ? ` · WW ${ww}` : ''}`,
          sourceLabel: 'SPC',
          lastOk: data.watchesFetchedAt,
          cadenceSec: CADENCE.spcWatch,
        };
        values = [
          { k: 'EVENT', v: event },
          ...(ww != null ? [{ k: 'WATCH', v: `WW ${ww}` }] : []),
        ];
        if (url) link = { href: url, label: ww != null ? `SPC WW ${ww}` : 'SPC watch page' };
      } else if (hit.kind === 'warning') {
        const event = String(p.event ?? 'Warning');
        const hookId = event.includes('Tornado')
          ? 'alert.Tornado Warning'
          : 'alert.Severe Thunderstorm Warning';
        req = {
          hookId,
          contextLabel: `${event.toUpperCase()}${p.senderName ? ` · ${String(p.senderName)}` : ''}`,
          issuedAt: typeof p.effective === 'string' ? p.effective : null,
          expiresAt: typeof p.expires === 'string' ? p.expires : null,
          sourceLabel: 'NWS',
          lastOk: data.warningsFetchedAt,
          cadenceSec: CADENCE.nwsAlerts,
          // Full NWS alert text for the drawer's scrollable block (spec A5).
          alertText:
            typeof p.description === 'string'
              ? {
                  description: p.description,
                  instruction: typeof p.instruction === 'string' ? p.instruction : undefined,
                }
              : null,
        };
        const rows: Array<[string, unknown]> = [
          ['EVENT', p.event],
          ['SEVERITY', p.severity],
          ['CERTAINTY', p.certainty],
          ['URGENCY', p.urgency],
          ['OFFICE', p.senderName],
        ];
        values = rows.filter(([, v]) => v != null).map(([k, v]) => ({ k, v: String(v) }));
      } else {
        // outlook contours — each hazard layer has its own registry entry.
        const label = String(p.LABEL2 ?? p.LABEL ?? '').trim();
        const hookId =
          hit.kind === 'outlook-cat'
            ? 'outlook.cat'
            : hit.kind === 'outlook-hail'
              ? 'outlook.hail'
              : hit.kind === 'outlook-wind'
                ? 'outlook.wind'
                : 'outlook.torn';
        req = {
          hookId,
          contextLabel: `DAY ${day} OUTLOOK${label ? ` · ${label.toUpperCase()}` : ''}`,
          issuedAt: parseSpcTime(p.ISSUE),
          expiresAt: parseSpcTime(p.VALID),
          sourceLabel: 'SPC',
          lastOk: data.catFetchedAt,
          cadenceSec: CADENCE.spcOutlook,
        };
        const rows: Array<[string, unknown]> = [
          ['LABEL', p.LABEL],
          ['CATEGORY', p.LABEL2],
          ['DN (%)', p.DN],
        ];
        values = rows
          .filter(([, v]) => v != null && String(v) !== '')
          .map(([k, v]) => ({ k, v: String(v) }));
      }

      // Deep link (spec B9): a selected storm rides the URL as ?storm=<ID>.
      stormRef.current = hit.kind === 'probsevere' && p.ID != null ? String(p.ID) : null;
      setSelection({ hit, values, link });
      pushUrl();
      openExplain(req);
    },
    [
      closeExplain,
      openExplain,
      pushUrl,
      day,
      data.psFetchedAt,
      data.warningsFetchedAt,
      data.watchesFetchedAt,
      data.catFetchedAt,
    ],
  );

  // Restore a ?storm=<ID> deep link once the first ProbSevere snapshot
  // arrives (spec B9). A vanished storm is dropped silently.
  const stormRestoreRef = useRef(initialStorm);
  useEffect(() => {
    const want = stormRestoreRef.current;
    if (!want || !data.psFc) return;
    const f = data.psFc.features.find((ft) => String(ft.properties?.ID ?? '') === want);
    if (!f) return;
    stormRestoreRef.current = null;
    handleHit({
      kind: 'probsevere',
      properties: (f.properties ?? {}) as Record<string, unknown>,
      geometry: f.geometry ?? null,
    });
  }, [data.psFc, handleHit]);

  // Per-field ⓘ chip in the selection readout (spec A4) — swaps the drawer
  // content without touching the map selection.
  const explainField = useCallback(
    (field: string, label: string) => {
      const hook = getFieldHook(field);
      if (!hook) return;
      openExplain({
        hookId: hook.id,
        contextLabel: `STORM OBJECT · ${label}`,
        issuedAt: data.psFetchedAt,
        sourceLabel: 'PS',
        lastOk: data.psFetchedAt,
        cadenceSec: CADENCE.probSevere,
      });
    },
    [openExplain, data.psFetchedAt],
  );

  const zoomToSelection = useCallback(() => {
    if (!selection?.hit.geometry) return;
    const bounds = bboxOfGeometry(selection.hit.geometry);
    if (bounds) setFit({ nonce: Date.now(), bounds });
  }, [selection]);

  // -------------------------------------------------------------- alert bar
  const fitFirstTornadoWarning = useCallback(() => {
    const f = data.tornadoWarnings[0];
    const bounds = f ? bboxOfGeometry(f.geometry) : null;
    if (bounds) setFit({ nonce: Date.now(), bounds });
  }, [data.tornadoWarnings]);

  // ------------------------------------------------------------- quiet card
  const quiet =
    data.warningsLoaded && !data.warningsDown && data.warningsFc.features.length === 0;
  useEffect(() => {
    if (quiet && !quietShownRef.current) {
      quietShownRef.current = true;
      setQuietVisible(true);
      const id = window.setTimeout(() => setQuietVisible(false), 8000);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [quiet]);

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
  const mapLayers = useMemo<LiveLayers>(
    () => (day === 1 ? layers : { ...layers, torn: false, hail: false, wind: false }),
    [layers, day],
  );

  const mapData = useMemo(
    () => ({
      catFc: data.catFc,
      tornFc: data.tornFc,
      hailFc: data.hailFc,
      windFc: data.windFc,
      warningsFc: data.warningsFc,
      watchesFc: data.watchesFc,
      mcdFc: data.mcdFc,
      psFc: data.psFc,
    }),
    [data],
  );

  // Copy the full deep link (view + layers + day + storm + frame stamp).
  const [linkCopied, setLinkCopied] = useState(false);
  const copyLink = useCallback(() => {
    const url = `${window.location.origin}${buildLiveUrl(viewRef.current, layersToSlugs(layersRef.current), {
      storm: stormRef.current,
      t: frameStampRef.current,
      day: dayRef.current,
      radar: serializeRadar(radarRef.current),
    })}`;
    try {
      void navigator.clipboard?.writeText(url);
    } catch {
      /* clipboard unavailable */
    }
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 2000);
  }, []);

  const activeFrame = frames[radarActive] ?? frames[frames.length - 1];
  void activeFrame;
  // Only the national USCOMP mosaic animates — static products and
  // single-site scans have no loop to play/scrub.
  const radarLoop = radarProductMeta(radarSource).loop;

  const layerPanelProps = {
    layers,
    onLayersChange,
    day,
    onDayChange,
    data,
    radar: {
      playing,
      speed,
      frameCount: frames.length,
      active: radarActive,
      // Freshness = last successful tile contact, not frame valid time —
      // frame times lag by design and would read permanently stale.
      newestFrameAt: radarContactAt ? new Date(radarContactAt) : null,
    },
    onRadarChange,
    radarSource,
    onRadarSourceChange,
    labelsVisible,
    onLabelsVisible: setLabelsVisible,
    reducedClutter,
    onReducedClutter: setReducedClutter,
  };

  return (
    <div className="relative flex min-h-0 flex-1">
      {/* Map area */}
      <div className="relative min-w-0 flex-1 overflow-hidden">
        <Suspense
          fallback={
            <div className="absolute inset-0 flex items-center justify-center bg-ground-0">
              <p className="font-mono text-[13px] text-ink-3">Loading map…</p>
            </div>
          }
        >
          <LiveMap
            initialView={initialView}
            layers={mapLayers}
            home={homeMarker}
            labelsVisible={labelsVisible}
            reducedClutter={reducedClutter}
            frames={frames}
            radarActive={radarActive}
            radar={radarSource}
            siteTick={siteTick}
            data={mapData}
            selectedGeometry={selection?.hit.geometry ?? null}
            fit={fit}
            onMoveEnd={onMoveEnd}
            onHit={handleHit}
            onSiteSelect={onSiteSelect}
            onReady={setMapInst}
            onRadarContact={setRadarContactAt}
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

        {/* Alert bar — national Tornado Warnings (live.md §8 / brief) */}
        {data.tornadoWarnings.length > 0 && (
          <div className="pointer-events-none absolute inset-x-3 top-3 z-10 mx-auto max-w-[640px]">
            <AlertBar warnings={data.tornadoWarnings} onView={fitFirstTornadoWarning} />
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

        {/* Top-right: layers toggle (below xl) + radar play/pause */}
        <div className="absolute top-3 right-3 z-10 flex gap-2">
          {layers.radar && radarLoop && (
            <button
              type="button"
              onClick={() => setPlaying((v) => !v)}
              aria-label={playing ? 'Pause radar loop' : 'Play radar loop'}
              title={playing ? 'Pause radar loop' : 'Play radar loop'}
              className="inline-flex size-9 cursor-pointer items-center justify-center rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] text-ink-2 shadow-drawer backdrop-blur-[8px] transition-colors duration-150 hover:text-ink-1"
            >
              {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            </button>
          )}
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

        {/* Floating layers card (768–1279) */}
        {!isWide && !isMobile && panelOpen && (
          <div className="absolute top-14 right-3 z-10 h-[min(560px,calc(100%-5rem))] w-[320px] overflow-hidden rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_96%,transparent)] shadow-drawer backdrop-blur-[8px]">
            <LayerPanel {...layerPanelProps} />
          </div>
        )}

        {/* Legend (desktop) */}
        <Legend className="absolute bottom-10 left-3 z-10 hidden md:block" radar={radarSource} />

        {/* Selection readout — the clicked object's real values (mono) */}
        {selection && selection.values.length > 0 && (
          <div className="absolute bottom-10 left-1/2 z-10 hidden w-[min(520px,calc(100%-2rem))] -translate-x-1/2 rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] px-3 py-2.5 shadow-drawer backdrop-blur-[8px] md:left-auto md:right-[372px] md:block md:translate-x-0 xl:right-[376px]">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="label-caps text-amber">Selected</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={copyLink}
                  title="Copy a deep link to this view and selection"
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-chip border border-line px-2 text-[11.5px] text-ink-2 hover:text-ink-1"
                >
                  <Link2 className="size-3" aria-hidden />
                  {linkCopied ? 'Copied' : 'Copy link'}
                </button>
                {selection.hit.geometry && (
                  <button
                    type="button"
                    onClick={zoomToSelection}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-chip border border-line px-2 text-[11.5px] text-ink-2 hover:text-ink-1"
                  >
                    <Crosshair className="size-3" aria-hidden />
                    Zoom
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Clear selection"
                  onClick={() => handleHit(null)}
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-chip border border-line text-ink-3 hover:text-ink-1"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              {selection.values.slice(0, 12).map(({ k, v, field }) => {
                const hasHook = field != null && getFieldHook(field) != null;
                return (
                  <div key={k} className="flex items-baseline justify-between gap-1.5 font-mono text-[11.5px]">
                    <dt className="text-ink-3">{k}</dt>
                    <dd className="flex min-w-0 items-baseline gap-1">
                      <span className="truncate text-ink-1">{v}</span>
                      {hasHook && (
                        <button
                          type="button"
                          aria-label={`Explain ${k}`}
                          title={`What is ${k}?`}
                          onClick={() => explainField(field, k)}
                          className="inline-flex size-4 shrink-0 translate-y-[1.5px] cursor-pointer items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:text-amber"
                        >
                          <Info className="size-3" aria-hidden />
                        </button>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {selection.link && (
              <a
                href={selection.link.href}
                target="_blank"
                rel="noreferrer"
                className="mt-1.5 inline-flex items-center gap-1 font-mono text-[11.5px] text-amber hover:text-amber-hover"
              >
                <ExternalLink className="size-3" aria-hidden />
                {selection.link.label}
              </a>
            )}
          </div>
        )}

        {/* Quiet state (live.md §7) — auto-dismiss 8s */}
        {quietVisible && (
          <div className="absolute bottom-24 left-1/2 z-10 w-[min(420px,calc(100%-2rem))] -translate-x-1/2 rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] p-4 text-center shadow-drawer backdrop-blur-[8px] md:bottom-14">
            <img src="/empty-quiet.svg" alt="" width={160} height={80} className="mx-auto mb-2" />
            <p className="text-[13px] text-ink-2">
              No active warnings. Radar and outlook layers are live.
            </p>
            <Link to="/learn" className="mt-1.5 inline-block text-[13px] text-amber hover:text-amber-hover">
              Explore the textbook →
            </Link>
          </div>
        )}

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

        {/* Mobile layers FAB (above zoom controls) */}
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          aria-label="Open layers"
          className={cn(
            'absolute right-3 bottom-52 z-10 inline-flex size-11 cursor-pointer items-center justify-center rounded-full border shadow-drawer backdrop-blur-[8px] md:hidden',
            'border-line bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] text-ink-1',
          )}
        >
          <Layers className="size-5" aria-hidden />
        </button>

        {/* Mobile radar pill (live.md §9): ◀ time ▶ + play */}
        {layers.radar && radarLoop && isMobile && (
          <div className="absolute bottom-20 left-1/2 z-10 flex h-10 -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] px-2 shadow-drawer backdrop-blur-[8px]">
            <button
              type="button"
              aria-label={playing ? 'Pause radar' : 'Play radar'}
              onClick={() => setPlaying((v) => !v)}
              className="inline-flex size-8 cursor-pointer items-center justify-center text-amber"
            >
              {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            </button>
            <button
              type="button"
              aria-label="Previous frame"
              onClick={() => onRadarChange({ active: (radarActive - 1 + frames.length) % frames.length })}
              className="cursor-pointer px-1 font-mono text-[12px] text-ink-2"
            >
              ◀
            </button>
            <span className="px-1 font-mono text-[12px] text-ink-1 tabular-nums">
              {activeFrame ? formatUtcTime(activeFrame.date) : '—'}
            </span>
            <button
              type="button"
              aria-label="Next frame"
              onClick={() => onRadarChange({ active: (radarActive + 1) % frames.length })}
              className="cursor-pointer px-1 font-mono text-[12px] text-ink-2"
            >
              ▶
            </button>
          </div>
        )}

        {/* Mobile layer sheet with Layers / Legend tabs (live.md §3–4) */}
        <Drawer open={isMobile && panelOpen} onOpenChange={setPanelOpen}>
          <DrawerContent className="max-h-[60vh] border-line bg-ground-1">
            <DrawerTitle className="sr-only">Map layers and legend</DrawerTitle>
            <div className="flex gap-1 border-b border-line px-4 pt-3 pb-2">
              {(['layers', 'legend', 'sounding'] as const).map((tab) => (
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
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {sheetTab === 'layers' ? (
                <LayerPanel {...layerPanelProps} />
              ) : sheetTab === 'sounding' ? (
                <SoundingsPanel />
              ) : (
                <div className="p-4">
                  <LegendContent radar={radarSource} />
                </div>
              )}
            </div>
          </DrawerContent>
        </Drawer>
      </div>

      {/* Docked layers panel ≥1280 (live.md §3) */}
      {isWide && (
        <aside className="flex w-[360px] shrink-0 flex-col border-l border-line bg-ground-1">
          <div className="min-h-0 flex-1">
            <LayerPanel {...layerPanelProps} />
          </div>
          <div className="max-h-[46%] shrink-0 overflow-y-auto border-t border-line">
            <SoundingsPanel />
          </div>
        </aside>
      )}
    </div>
  );
}
