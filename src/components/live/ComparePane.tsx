// ComparePane — the RIGHT pane of dual-pane compare (v11 Wave 2A, desktop
// ≥1280 only; Live.tsx gates mount). A second instance of the live-state
// shape next to Live.tsx's original (left) state: own mode (mini mode-picker
// chip row pinned top-left), own layers, own radar/obs/satellite/model
// selections, own transport slot, own coverage rings + press-and-hold. The
// docked layers panel edits this pane while it's active — its LayerPanel /
// SoundingsPanel props are lifted to Live.tsx via onPanelProps so the aside
// (which lives outside the panes row) can render them. Camera sync + the
// active-pane outline are owned by Live.tsx; this component just reports its
// map instance and activates on pointer-down.
//
// Deliberately trimmed vs the left pane: no URL serialization (the URL
// carries the right pane's mode only), no home/location marker, no
// selection readout (map hits route to the shared explain drawer through
// the onHit prop), no mobile sheets (the pane never exists below 1280px).

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import type { Geometry } from 'geojson';
import { formatUtcTime } from '@/lib/format';
import { LOOP_SPANS, bboxOfGeometry, computeRadarFrames } from '@/lib/map-utils';
import type { BasemapId, LiveMode, LoopSpan, RadarFrame } from '@/lib/map-utils';
import { DEFAULT_OBS, DEFAULT_RADAR, SITE_PRODUCT_META } from '@/lib/radar';
import type { ObsProduct, RadarSource } from '@/lib/radar';
import { DEFAULT_MODEL, FIELDS, MODELS, forecastHour, serializeModel } from '@/lib/models';
import type { ModelSelection } from '@/lib/models';
import type { SndViewTarget } from '@/components/live/SoundingModal';
import { DEFAULT_SAT, SAT_PRODUCTS, SAT_SATELLITE_META, satProductId } from '@/lib/satellite';
import type { SatFrame, SatSelection } from '@/lib/satellite';
import { resolveNearestSiteId } from '@/lib/nexrad-net';
import { trpc } from '@/providers/trpc';
import { keepPreviousData } from '@tanstack/react-query';
import { useLiveData, DEFAULT_LAYERS } from '@/components/live/useLiveData';
import type { LiveLayers } from '@/components/live/useLiveData';
import type { LayerPanelProps } from '@/components/live/LayerPanel';
import ModeSwitcher from '@/components/live/ModeSwitcher';
import TransportBar, { SiteTransportBar } from '@/components/live/TransportBar';
import type { SiteTransportState, TransportFrame } from '@/components/live/TransportBar';
import Legend from '@/components/live/Legend';
import type { MapHit } from '@/components/live/LiveMap';
import { useSiteTileVerdict } from '@/components/live/useSiteTiles';
import { useL2Status } from '@/components/live/useL2Status';
import { l2ChipModel } from '@/lib/l2';
import { effectiveOverlays, readOverlayPrefs, writeOverlayPref, OVERLAY_KEYS } from '@/lib/overlays';
import type { LayerPrefKey, LayerPrefs, OverlayState } from '@/lib/overlays';

const LiveMap = lazy(() => import('@/components/live/LiveMap'));

/** Everything the docked aside needs to edit this pane while it's active. */
export interface ComparePanePanel {
  mode: LiveMode;
  layerPanelProps: LayerPanelProps;
  soundingsProps: {
    station: string | null;
    onStationChange: (id: string) => void;
    onOpenFullView?: (view: { station: string | null; valid: string | null }) => void;
  };
  /** Route a "zoom to selection" request at this pane's map. */
  fitToGeometry: (g: Geometry) => void;
}

export interface ComparePaneProps {
  /** Right-pane mode — owned by the pane store in Live.tsx (deep-linked). */
  mode: LiveMode;
  onModeChange: (mode: LiveMode) => void;
  /** Active-pane outline + pointer activation (Live.tsx owns the store). */
  active: boolean;
  onActivate: () => void;
  /** Camera seed — the left pane's current view when the split opens. */
  initialView: { lng: number; lat: number; zoom: number };
  basemap: BasemapId;
  onBasemapChange: (v: BasemapId) => void;
  onBasemapError: () => void;
  /** Display settings are global (both maps). */
  labelsVisible: boolean;
  onLabelsVisible: (v: boolean) => void;
  reducedClutter: boolean;
  onReducedClutter: (v: boolean) => void;
  /** Map hits route to the shared alert-card stack / selection (Live.tsx). */
  onHit: (hits: MapHit[]) => void;
  /** Amber highlight for THIS pane's selection (null when the left pane owns it). */
  selectedGeometry: Geometry | null;
  onMapReady: (map: MLMap | null) => void;
  /** Lifted LayerPanel/SoundingsPanel props for the docked aside. */
  onPanelProps: (p: ComparePanePanel) => void;
  /** Open the full-window sounding modal (v12 Wave 3C) — owned by Live.tsx
   * so both panes share the one modal. */
  onOpenSndView?: (target: SndViewTarget) => void;
}

export default function ComparePane(props: ComparePaneProps) {
  const { mode, onModeChange } = props;

  // ------------------------------------------------------ live-state shape
  const [layers, setLayers] = useState<LiveLayers>(() => ({ ...DEFAULT_LAYERS, ...readOverlayPrefs('radar') }));
  const [day, setDay] = useState<1 | 2 | 3>(1);
  const [radarSource, setRadarSource] = useState<RadarSource>(DEFAULT_RADAR);
  const [obsProduct, setObsProduct] = useState<ObsProduct>(DEFAULT_OBS);
  const [obsBackdrop, setObsBackdrop] = useState(false);
  const [satSel, setSatSel] = useState<SatSelection>(DEFAULT_SAT);
  const [satGlm, setSatGlm] = useState(false);
  const [satActive, setSatActive] = useState(0);
  const satDroppedStampsRef = useRef<Set<string>>(new Set());
  const [satDropped, setSatDropped] = useState(0);
  const [soundingStation, setSoundingStation] = useState<string | null>(null);
  const [modelSel, setModelSel] = useState<ModelSelection | null>(null);
  const [modelRunToken, setModelRunToken] = useState<string | null>(null);
  const [modelOpacity, setModelOpacity] = useState(FIELDS.refc.defaultOpacity);
  const [modelIndex, setModelIndex] = useState(0);
  const [modelContactAt, setModelContactAt] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [loopSpan, setLoopSpan] = useState<LoopSpan>('1h');
  const [frames, setFrames] = useState<RadarFrame[]>(() => {
    const spec = LOOP_SPANS['1h'];
    return computeRadarFrames(spec.count, spec.strideMin);
  });
  const [radarActive, setRadarActive] = useState(() => frames.length - 1);
  const [playing, setPlaying] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [speed, setSpeed] = useState(1);
  const [radarContactAt, setRadarContactAt] = useState<number | null>(null);
  const [coverageRings, setCoverageRings] = useState(false);
  const [nearestChip, setNearestChip] = useState<string | null>(null);
  const [fit, setFit] = useState<{ nonce: number; bounds: [number, number, number, number] } | null>(null);
  const [siteTick, setSiteTick] = useState(0);
  // Same 2-min "latest" roll as the left pane (v14 Wave 8): OBS-mode
  // MRMS/EET tiles carry no time token, so the source re-keys on a tick.
  const [obsTick, setObsTick] = useState(0);
  useEffect(() => {
    if (mode !== 'obs') return;
    const id = window.setInterval(() => setObsTick((t) => t + 1), 120_000);
    return () => window.clearInterval(id);
  }, [mode]);

  const radarRef = useRef(radarSource);
  radarRef.current = radarSource;
  const modelRef = useRef(modelSel);
  modelRef.current = modelSel;
  const loopSpanRef = useRef(loopSpan);
  loopSpanRef.current = loopSpan;

  // ------------------------------------------------------------- data plane
  // Per-mode layer scoping (v11 Wave 2C, full toggle set in v15) — same
  // rules as the left pane: RADAR owns the layer defaults; other modes read
  // their persisted opt-ins over quiet defaults (the prefs are per-mode,
  // app-global — both panes share them).
  const [overlayPrefs, setOverlayPrefs] = useState<Partial<Record<LiveMode, LayerPrefs>>>(() => ({
    models: readOverlayPrefs('models'),
    satellite: readOverlayPrefs('satellite'),
    obs: readOverlayPrefs('obs'),
    soundings: readOverlayPrefs('soundings'),
    nadocast: readOverlayPrefs('nadocast'),
  }));
  const effectiveLayers = useMemo<LiveLayers>(() => {
    if (mode === 'radar') return layers;
    return {
      ...effectiveOverlays(mode, DEFAULT_LAYERS, overlayPrefs[mode]),
      radarOpacity: overlayPrefs[mode]?.radarOpacity ?? DEFAULT_LAYERS.radarOpacity,
    };
  }, [mode, layers, overlayPrefs]);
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
  const onOverlayChange = useCallback(
    (key: LayerPrefKey, v: boolean | number) => {
      writeOverlayPref(mode, key, v);
      if (mode === 'radar') {
        setLayers((prev) =>
          key === 'radarOpacity'
            ? { ...prev, radarOpacity: typeof v === 'number' ? v : prev.radarOpacity }
            : { ...prev, [key]: Boolean(v) },
        );
      } else {
        setOverlayPrefs((p) => ({ ...p, [mode]: { ...p[mode], [key]: v } as LayerPrefs }));
      }
    },
    [mode],
  );
  // The panel edits the ACTIVE mode's effective layers — in non-RADAR modes
  // each changed toggle writes through to that mode's persisted prefs.
  const onPanelLayersChange = useCallback(
    (next: LiveLayers) => {
      if (mode === 'radar') {
        setLayers(next);
        return;
      }
      const patch: LayerPrefs = {};
      for (const k of OVERLAY_KEYS) {
        if (next[k] !== effectiveLayers[k]) patch[k] = next[k];
      }
      if (next.radarOpacity !== effectiveLayers.radarOpacity) patch.radarOpacity = next.radarOpacity;
      for (const [k, v] of Object.entries(patch)) {
        writeOverlayPref(mode, k as LayerPrefKey, v);
      }
      setOverlayPrefs((p) => ({ ...p, [mode]: { ...p[mode], ...patch } }));
    },
    [mode, effectiveLayers],
  );
  // RADAR-mode layer toggles through the main panel sections persist too
  // (same shared per-mode store as the left pane).
  useEffect(() => {
    for (const k of OVERLAY_KEYS) writeOverlayPref('radar', k, layers[k]);
    writeOverlayPref('radar', 'radarOpacity', layers.radarOpacity);
  }, [layers]);
  const dataLayers = useMemo<LiveLayers>(
    () => ({ ...effectiveLayers, lsr: effectiveLayers.lsr && mode === 'obs' }),
    [effectiveLayers, mode],
  );
  const data = useLiveData(dataLayers, day, mode === 'models' ? modelSel : null, modelRunToken);

  const satProduct = satProductId(satSel);
  const satTimesQ = trpc.satellite.times.useQuery(
    { product: satProduct },
    { enabled: mode === 'satellite', refetchInterval: 300_000, retry: 1, placeholderData: keepPreviousData },
  );
  const satFailed = mode === 'satellite' && (satTimesQ.isError || satTimesQ.data?.ok === false);
  const satStale = satTimesQ.data?.ok === true ? satTimesQ.data.stale : false;
  const satFrames = useMemo<SatFrame[]>(() => {
    const all = satTimesQ.data?.ok === true ? satTimesQ.data.frames : [];
    if (all.length === 0) return [];
    return all.filter((f) => !satDroppedStampsRef.current.has(f.stamp));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [satTimesQ.data, satDropped]);

  const onSatFrameError = useCallback((stamp: string) => {
    if (stamp === 'latest' || satDroppedStampsRef.current.has(stamp)) return;
    satDroppedStampsRef.current.add(stamp);
    setSatDropped((d) => d + 1);
  }, []);

  const satInitRef = useRef<string | null>(null);
  useEffect(() => {
    if (satFrames.length === 0) return;
    if (satInitRef.current !== satProduct) {
      satInitRef.current = satProduct;
      setSatActive(satFrames.length - 1);
    } else {
      setSatActive((i) => Math.min(i, satFrames.length - 1));
    }
  }, [satFrames, satProduct]);

  // --------------------------------------------------------------- handlers
  const handleModeChange = useCallback(
    (next: LiveMode) => {
      if (next === 'models' && !modelRef.current) {
        setModelSel(DEFAULT_MODEL);
        modelRef.current = DEFAULT_MODEL;
      }
      onModeChange(next);
    },
    [onModeChange],
  );

  const onSiteSelect = useCallback((id4: string) => {
    const cur = radarRef.current;
    setRadarSource({ kind: 'site', site: id4, product: cur.kind === 'site' ? cur.product : 'ref' });
  }, []);

  const onLoopSpanChange = useCallback((next: LoopSpan) => {
    setLoopSpan(next);
    const spec = LOOP_SPANS[next];
    const fr = computeRadarFrames(spec.count, spec.strideMin);
    setFrames(fr);
    setRadarActive(fr.length - 1);
  }, []);

  const onModelChange = useCallback((next: ModelSelection | null) => {
    const prev = modelRef.current;
    setModelSel(next);
    modelRef.current = next;
    if (next && prev) {
      if (next.field !== prev.field) setModelOpacity(FIELDS[next.field].defaultOpacity);
      if (next.model !== prev.model) setModelRunToken(null);
    }
  }, []);

  const onModelRunChange = useCallback((token: string | null) => {
    setModelRunToken(token);
    setModelIndex(0);
  }, []);

  const onStationSelect = useCallback((id: string) => {
    setSoundingStation(id);
  }, []);

  // Press-and-hold (RADAR mode) — snap to the nearest tile-servable NEXRAD
  // site via the shared fetch-bus registry, then show the transient chip.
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

  // Single-site `-0` tiles re-key every 2 min (same trick as the left pane).
  useEffect(() => {
    if (radarSource.kind !== 'site') return;
    const id = window.setInterval(() => setSiteTick((t) => t + 1), 120_000);
    return () => window.clearInterval(id);
  }, [radarSource.kind]);

  // Roll the national frame list forward every minute.
  useEffect(() => {
    const id = window.setInterval(() => {
      setFrames((prev) => {
        const spec = LOOP_SPANS[loopSpanRef.current];
        const next = computeRadarFrames(spec.count, spec.strideMin);
        return next[next.length - 1].stamp !== prev[prev.length - 1]?.stamp ? next : prev;
      });
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Pause on tab hide.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // ---------------------------------------------------- unified transport
  const isNatLoop = radarSource.kind === 'national' && radarSource.product === 'n0q';
  const modelActive =
    mode === 'models' && modelSel != null && !data.modelFailed && data.modelTimes.length > 0;
  const radarAnimated = layers.radar && loopEnabled;
  const transportTarget: 'model' | 'national' | 'satellite' | null =
    mode === 'models'
      ? modelActive
        ? 'model'
        : null
      : mode === 'radar'
        ? isNatLoop && radarAnimated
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
      }));
    }
    if (transportTarget === 'satellite') {
      return satFrames.map((f) => ({ key: f.stamp, label: f.label, title: `Valid ${f.label}` }));
    }
    return [];
  }, [transportTarget, modelSel, data.modelTimes, frames, satFrames]);

  const transportIndex =
    transportTarget === 'model' ? modelIndex : transportTarget === 'satellite' ? satActive : radarActive;
  const transportTitle =
    transportTarget === 'model' && modelSel
      ? `${MODELS[modelSel.model].label} · ${FIELDS[modelSel.field].short}`
      : transportTarget === 'satellite'
        ? `${SAT_SATELLITE_META[satSel.sat].label.toUpperCase()} · ${
            SAT_PRODUCTS[satSel.product]?.label.toUpperCase() ?? satSel.product.toUpperCase()
          }`
        : `NATIONAL LOOP · ${LOOP_SPANS[loopSpan].label}`;

  const showSiteChip =
    mode === 'radar' && radarSource.kind === 'site' && layers.radar && !transportTarget;
  // Same Wave-2C site transport as the left pane: disabled play + honest
  // tile-health status + national-loop quick action — the slot never empties.
  const siteVerdict = useSiteTileVerdict(radarSource, siteTick);
  // Wave 3B: compare pane site mode runs on the L2 engine too (per-pane
  // status poll); the IEM verdict only matters when the engine errored.
  const l2Active = mode === 'radar' && layers.radar && radarSource.kind === 'site';
  const l2Engine = useL2Status(l2Active && radarSource.kind === 'site' ? radarSource.site : null, l2Active);
  const l2Model = useMemo(
    () => l2ChipModel(l2Engine.state, l2Engine.status?.time ?? null),
    [l2Engine],
  );
  const [siteStatusDismissed, setSiteStatusDismissed] = useState<string | null>(null);
  const siteKey = radarSource.kind === 'site' ? `${radarSource.site}:${radarSource.product}` : '';
  const siteTransportState: SiteTransportState =
    l2Active && l2Engine.state !== 'error'
      ? l2Engine.state === 'ready'
        ? 'ok'
        : 'loading'
      : siteVerdict === 'idle' || siteVerdict === 'loading'
        ? 'loading'
        : siteStatusDismissed === `${siteKey}:${siteVerdict}`
          ? 'ok'
          : siteVerdict;
  const onViewNationalLoop = useCallback(() => {
    setRadarSource({ kind: 'national', product: 'n0q' });
  }, []);

  const onTransportIndex = useCallback(
    (i: number) => {
      if (transportTarget === 'model') setModelIndex(i);
      else if (transportTarget === 'satellite') setSatActive(i);
      else setRadarActive(i);
    },
    [transportTarget],
  );

  // Reset/clamp the model frame index when the run (or frame count) changes.
  const modelRunRef = useRef<string | null>(null);
  useEffect(() => {
    const count = data.modelTimes.length;
    if (data.modelRun && data.modelRun !== modelRunRef.current) {
      modelRunRef.current = data.modelRun;
      setModelIndex(Math.max(0, count - 1));
    } else {
      setModelIndex((i) => Math.min(i, Math.max(0, count - 1)));
    }
  }, [data.modelRun, data.modelTimes.length]);

  // Frame-level honesty: track frames whose upstream GetMap failed.
  const modelResetKey = modelSel ? `${serializeModel(modelSel)}|${data.modelRunToken ?? ''}` : null;
  const modelFailedFramesRef = useRef<Set<number>>(new Set());
  const [modelFailedFrames, setModelFailedFrames] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    modelFailedFramesRef.current = new Set();
    setModelFailedFrames(new Set());
  }, [modelResetKey]);
  const onModelFrameError = useCallback((index: number) => {
    if (modelFailedFramesRef.current.has(index)) return;
    modelFailedFramesRef.current.add(index);
    setModelFailedFrames(new Set(modelFailedFramesRef.current));
  }, []);
  const modelFrameFailed = modelActive && modelFailedFrames.has(modelIndex);

  const onModelContact = useCallback((t: number) => setModelContactAt(t), []);

  // ------------------------------------------------------------- play loop
  useEffect(() => {
    if (!playing || !transportTarget) return;
    const count = transportFrames.length;
    if (count === 0) return;
    const id = window.setInterval(() => {
      if (transportTarget === 'model') setModelIndex((a) => (a + 1) % count);
      else if (transportTarget === 'satellite') setSatActive((a) => (a + 1) % count);
      else setRadarActive((a) => (a + 1) % count);
    }, 900 / speed);
    return () => window.clearInterval(id);
  }, [playing, speed, transportTarget, transportFrames.length]);

  // ------------------------------------------------- lifted panel props
  const fitToGeometry = useCallback((g: Geometry) => {
    const bounds = bboxOfGeometry(g);
    if (bounds) setFit({ nonce: Date.now(), bounds });
  }, []);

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

  const layerPanelProps = useMemo<LayerPanelProps>(
    () => ({
      layers: effectiveLayers,
      onLayersChange: onPanelLayersChange,
      day,
      onDayChange: setDay,
      data,
      mode,
      radar: { newestFrameAt: radarContactAt ? new Date(radarContactAt) : null },
      loopEnabled,
      onLoopEnabled: setLoopEnabled,
      loopSpan,
      onLoopSpanChange,
      basemap: props.basemap,
      onBasemapChange: props.onBasemapChange,
      radarSource,
      onRadarSourceChange: setRadarSource,
      obs: obsProduct,
      onObsChange: setObsProduct,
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
      labelsVisible: props.labelsVisible,
      onLabelsVisible: props.onLabelsVisible,
      reducedClutter: props.reducedClutter,
      onReducedClutter: props.onReducedClutter,
      coverageRings,
      onCoverageRings: setCoverageRings,
      overlays,
      onOverlayChange,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      effectiveLayers,
      onPanelLayersChange,
      day,
      data,
      mode,
      radarContactAt,
      loopEnabled,
      loopSpan,
      onLoopSpanChange,
      props.basemap,
      props.onBasemapChange,
      radarSource,
      obsProduct,
      obsBackdrop,
      satSel,
      satGlm,
      satStale,
      satFailed,
      satDropped,
      satTimesQ.data,
      modelSel,
      onModelChange,
      modelRunToken,
      onModelRunChange,
      modelOpacity,
      modelContactAt,
      modelFrameFailed,
      props.labelsVisible,
      props.onLabelsVisible,
      props.reducedClutter,
      props.onReducedClutter,
      coverageRings,
      overlays,
      onOverlayChange,
    ],
  );

  const panel = useMemo<ComparePanePanel>(
    () => ({
      mode,
      layerPanelProps,
      soundingsProps: {
        station: soundingStation,
        onStationChange: setSoundingStation,
        onOpenFullView: props.onOpenSndView
          ? (view) => props.onOpenSndView?.({ kind: 'raob', station: view.station ?? soundingStation, valid: view.valid })
          : undefined,
      },
      fitToGeometry,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, layerPanelProps, soundingStation, fitToGeometry, props.onOpenSndView],
  );
  const onPanelPropsRef = useRef(props.onPanelProps);
  onPanelPropsRef.current = props.onPanelProps;
  useEffect(() => {
    onPanelPropsRef.current(panel);
  }, [panel]);

  // ---------------------------------------------------------------- render
  return (
    <div
      className="relative min-w-0 flex-1 overflow-hidden border-l border-line"
      style={props.active ? { boxShadow: 'inset 0 0 0 2px var(--accent)' } : undefined}
      onPointerDownCapture={props.onActivate}
      data-testid="compare-pane"
    >
      <Suspense
        fallback={
          <div className="absolute inset-0 flex items-center justify-center bg-ground-0">
            <p className="font-mono text-[13px] text-ink-3">Loading map…</p>
          </div>
        }
      >
        <LiveMap
          initialView={props.initialView}
          layers={mapLayers}
          home={null}
          labelsVisible={props.labelsVisible}
          reducedClutter={props.reducedClutter}
          frames={frames}
          radarActive={radarActive}
          loopEnabled={loopEnabled}
          radar={radarSource}
          siteTick={siteTick}
          // Wave 3B: compare pane site mode rides the L2 engine too (own
          // status poll per pane; IEM fallback only on engine error).
          l2Tiles={l2Model.tiles}
          l2VolumeTime={l2Engine.status?.time ?? null}
          l2Tilt={1}
          l2Frames={[]}
          l2FrameActive={0}
          basemap={props.basemap}
          onBasemapError={props.onBasemapError}
          mode={mode}
          obs={obsProduct}
          obsBackdrop={obsBackdrop}
          obsTick={obsTick}
          satProduct={satProduct}
          satFrames={satFrames}
          satActive={satActive}
          satGlm={satGlm}
          onSatFrameError={onSatFrameError}
          onStationSelect={onStationSelect}
          onStationDblClick={(id) => {
            setSoundingStation(id);
            props.onOpenSndView?.({ kind: 'raob', station: id });
          }}
          model={mode === 'models' && modelSel && !data.modelFailed ? modelSel : null}
          modelFrames={data.modelTimes}
          modelRunToken={data.modelRunToken}
          modelIndex={modelIndex}
          modelOpacity={modelOpacity}
          data={mapData}
          selectedGeometry={props.selectedGeometry}
          fit={fit}
          onMoveEnd={() => {}}
          onHit={props.onHit}
          onSiteSelect={onSiteSelect}
          coverageRings={coverageRings}
          onPressHold={onPressHold}
          onReady={props.onMapReady}
          onRadarContact={setRadarContactAt}
          onModelContact={onModelContact}
          onModelFrameError={onModelFrameError}
        />
      </Suspense>

      {/* Mini mode picker — this pane's own mode, pinned top-left. */}
      <div className="absolute top-2 left-2 z-10 w-[230px] rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] p-1 shadow-drawer backdrop-blur-[8px]">
        <ModeSwitcher compact mode={mode} onChange={handleModeChange} />
      </div>

      {/* Unified transport — this pane's own slot. */}
      {transportTarget && transportFrames.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
          <TransportBar
            title={transportTitle}
            frames={transportFrames}
            index={transportIndex}
            playing={playing}
            speed={speed}
            onIndex={onTransportIndex}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onSpeed={setSpeed}
            stale={transportTarget === 'model' ? data.modelStale : transportTarget === 'satellite' ? satStale : undefined}
          />
        </div>
      )}

      {/* Site mode: transport slot with disabled play + tile-health status +
          national-loop quick action (single-site scans don't loop). */}
      {showSiteChip && radarSource.kind === 'site' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
          <SiteTransportBar
            title={`${radarSource.site} · ${SITE_PRODUCT_META[radarSource.product].label.toUpperCase()} · LATEST SCAN ${
              radarContactAt ? formatUtcTime(radarContactAt) : '—'
            }`}
            state={siteTransportState}
            onDismissStatus={() => setSiteStatusDismissed(`${siteKey}:${siteVerdict}`)}
            onViewNational={onViewNationalLoop}
          />
        </div>
      )}

      {/* Model feed failure — honest amber chip. */}
      {mode === 'models' && modelSel && data.modelFailed && (
        <div
          role="status"
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
        >
          MODEL DATA UNAVAILABLE
        </div>
      )}
      {mode === 'models' && modelSel && !data.modelFailed && modelFrameFailed && (
        <div
          role="status"
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
        >
          THIS FRAME UNAVAILABLE UPSTREAM
        </div>
      )}

      {/* Satellite times API down — single latest image. */}
      {mode === 'satellite' && satFailed && (
        <div
          role="status"
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
        >
          SATELLITE TIMES UNAVAILABLE — SHOWING LATEST IMAGE
        </div>
      )}

      {/* Press-and-hold result chip. */}
      {nearestChip && (
        <div
          role="status"
          className="absolute top-2 left-1/2 z-20 -translate-x-1/2 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] tracking-wide text-amber shadow-drawer backdrop-blur-sm"
        >
          NEAREST SITE: {nearestChip}
        </div>
      )}

      {/* SOUNDINGS mode empty-state hint. */}
      {mode === 'soundings' && !soundingStation && (
        <div className="pointer-events-none absolute bottom-16 left-1/2 z-10 -translate-x-1/2">
          <span className="rounded-chip border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-3 py-1.5 font-mono text-[11px] tracking-wide text-ink-2 shadow-drawer backdrop-blur-[8px]">
            Click a station dot for its observed RAOB sounding.
          </span>
        </div>
      )}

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
    </div>
  );
}
