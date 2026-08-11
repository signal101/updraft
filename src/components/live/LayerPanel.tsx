// Layers panel content (live.md §3) — LayerToggleRow pattern from design.md
// §7.6: color swatch + name + mini FreshnessChip + switch; expanding a row
// reveals its opacity slider. Rendered docked (≥1280), as a floating card
// (768–1279), or inside the mobile bottom sheet by Live.tsx.

import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, HelpCircle, LocateFixed } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import FreshnessChip from '@/components/FreshnessChip';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { CADENCE, computeFreshness } from '@/lib/freshness';
import type { FreshnessState } from '@/lib/freshness';
import { useNow } from '@/hooks/useNow';
import { useSavedLocation } from '@/hooks/useSavedLocation';
import { LOOP_SPANS, LOOP_SPAN_IDS, LSR_COLORS, SPC_CAT_COLORS, THREAT } from '@/lib/map-utils';
import type { BasemapId, LiveMode, LoopSpan } from '@/lib/map-utils';
import {
  NATIONAL_PRODUCT_META,
  OBS_PRODUCTS,
  RADAR_NATIONAL_PRODUCTS,
  SITE_PRODUCT_GROUPS,
  SITE_PRODUCT_META,
  SITE_PRODUCTS,
  filterSites,
  nearestSite,
  radarProductMeta,
} from '@/lib/radar';
import type { ObsProduct, RadarSource } from '@/lib/radar';
import { elevationLabel } from '@/lib/l2';
import type { L2ProductId, L2TiltAngle } from '@/lib/l2';
import {
  SAT_ATTRIBUTION,
  SAT_BANDS,
  SAT_COMPOSITE_PRODUCTS,
  SAT_PRODUCTS,
  SAT_RGB_PRODUCTS,
  SAT_SATELLITES,
  SAT_SATELLITE_META,
  SAT_SECTORS,
  SAT_SECTOR_META,
} from '@/lib/satellite';
import type { SatSelection } from '@/lib/satellite';
import {
  DEFAULT_MODEL,
  FIELDS,
  MODELS,
  MODEL_IDS,
  fieldsForModel,
  fieldsInGroup,
  formatRunToken,
  modelServesField,
} from '@/lib/models';
import type { ModelSelection } from '@/lib/models';
import { effectiveOverlays } from '@/lib/overlays';
import type { LayerPrefKey, OverlayState } from '@/lib/overlays';
import NadocastPanel from '@/components/live/NadocastPanel';
import { trpc } from '@/providers/trpc';
import { keepPreviousData } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import type { LiveData, LiveLayers } from './useLiveData';

export interface RadarControlState {
  newestFrameAt: Date | null;
}

export interface LayerPanelProps {
  layers: LiveLayers;
  onLayersChange: (next: LiveLayers) => void;
  data: LiveData;
  radar: RadarControlState;
  /** National composite loop on/off; default on. */
  loopEnabled: boolean;
  onLoopEnabled: (v: boolean) => void;
  /** National loop span preset (1h|3h|6h). */
  loopSpan: LoopSpan;
  onLoopSpanChange: (v: LoopSpan) => void;
  /** Basemap selection (dark CARTO / Esri satellite). */
  basemap: BasemapId;
  onBasemapChange: (v: BasemapId) => void;
  /** Active top-level mode — the panel shows ONLY this mode's contextual
   * controls (plus the always-present MAP section). */
  mode: LiveMode;
  /** Active radar product/site selection (drives the map raster source). */
  radarSource: RadarSource;
  onRadarSourceChange: (next: RadarSource) => void;
  /** Site mode: one TILT entry per unique elevation angle (mapped to the
   * ACTIVE product's cut), the product→cuts map, selected tilt + setter. */
  l2TiltCuts?: L2TiltAngle[] | null;
  l2Products?: Partial<Record<L2ProductId, number[]>> | null;
  l2Tilt?: number;
  onL2TiltChange?: (tilt: number) => void;
  /** OBS-mode product (MRMS Q2 / echo tops). */
  obs: ObsProduct;
  onObsChange: (next: ObsProduct) => void;
  /** OBS-mode composite-reflectivity backdrop toggle. */
  obsBackdrop: boolean;
  onObsBackdrop: (v: boolean) => void;
  /** SATELLITE-mode selection + GLM toggle + feed state. */
  sat: SatSelection;
  onSatChange: (next: SatSelection) => void;
  satGlm: boolean;
  onSatGlm: (v: boolean) => void;
  satStale: boolean;
  satFailed: boolean;
  /** Frames dropped from the playlist (archive-gap 404s). */
  satDropped: number;
  satFetchedAt: Date | null;
  /** Model preview selection; null = model overlay off. */
  model: ModelSelection | null;
  onModelChange: (next: ModelSelection | null) => void;
  /** Requested model run token; null = latest run. */
  modelRunToken: string | null;
  onModelRunChange: (token: string | null) => void;
  modelOpacity: number; // 0.3–1
  onModelOpacity: (v: number) => void;
  /** Last successful model-frame image contact (freshness chip). */
  modelContactAt: Date | null;
  /** True when the ACTIVE model frame image failed to load upstream (e.g.
   * RAP 1-h precip has no f00) — honest chip, never a silent blank. */
  modelFrameFailed: boolean;
  labelsVisible: boolean;
  onLabelsVisible: (v: boolean) => void;
  reducedClutter: boolean;
  onReducedClutter: (v: boolean) => void;
  /** SPC outlook day tab (spec B3) — drives the categorical layer. */
  day: 1 | 2 | 3;
  onDayChange: (day: 1 | 2 | 3) => void;
  /** RADAR-mode NEXRAD site coverage rings (v11 Wave 2A). */
  coverageRings: boolean;
  onCoverageRings: (v: boolean) => void;
  /** Effective per-mode layer enables (v11 Wave 2C, full set in v15). In
   * non-RADAR modes the panel shows a collapsed OVERLAYS section so users
   * can opt into the radar-family overlays; omitted → derived from `layers`
   * (legacy). */
  overlays?: OverlayState;
  onOverlayChange?: (key: LayerPrefKey, v: boolean | number) => void;
}

/** Model feed cadence for freshness chips (TDS runs refresh ≤ hourly). */
const MODEL_CADENCE_SEC = 600;

interface RowChipSpec {
  source: string;
  lastOk: string | Date | null;
  cadenceSec: number;
  stale?: boolean;
}

function LayerRow({
  swatch,
  name,
  chip,
  trailing,
  on,
  onToggle,
  hint,
  expandable = false,
  children,
}: {
  swatch: ReactNode;
  name: string;
  chip?: RowChipSpec;
  /** Extra affordance between the freshness chip and the "?" (e.g. a live
   * count chip). */
  trailing?: ReactNode;
  on: boolean;
  onToggle: (v: boolean) => void;
  /** One-line hover tooltip for the trailing "?" (v14 Wave 7 — the long
   * generic explainers were removed from default views at the user's
   * direction; a short factual hint survives on hover only). */
  hint?: string;
  expandable?: boolean;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-chip transition-colors duration-150 hover:bg-ground-2">
      <div className="flex items-center gap-2.5 px-2 py-2">
        <button
          type="button"
          onClick={() => expandable && setExpanded((e) => !e)}
          className={cn('flex min-w-0 flex-1 items-center gap-2.5 text-left', expandable ? 'cursor-pointer' : 'cursor-default')}
          aria-expanded={expandable ? expanded : undefined}
        >
          <span
            className={cn('h-3.5 w-3.5 shrink-0 rounded-[4px] border transition-opacity', !on && 'opacity-35')}
            aria-hidden
          >
            {swatch}
          </span>
          <span className={cn('truncate text-[13px] font-medium', on ? 'text-ink-1' : 'text-ink-3')}>{name}</span>
          {expandable && (
            <ChevronDown className={cn('size-3.5 shrink-0 text-ink-3 transition-transform duration-200', expanded && 'rotate-180')} aria-hidden />
          )}
        </button>
        {chip && (
          <FreshnessChip
            source={chip.source}
            lastOk={chip.lastOk}
            cadenceSec={chip.cadenceSec}
            stale={chip.stale}
            className="hidden xl:inline-flex"
          />
        )}
        {trailing}
        {hint && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`What is ${name}?`}
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:text-amber"
                >
                  <HelpCircle className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="left" className="max-w-[260px] text-[12px]">
                {hint}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        <Switch checked={on} onCheckedChange={onToggle} aria-label={`Toggle ${name}`} className="shrink-0 cursor-pointer" />
      </div>
      {expandable && expanded && children && (
        <div className="border-t border-line px-3 pt-2.5 pb-3">{children}</div>
      )}
    </div>
  );
}

function Swatch({ color, dashed = false }: { color: string; dashed?: boolean }) {
  return (
    <span
      className="block h-full w-full rounded-[4px]"
      style={{
        backgroundColor: `${color}2E`,
        border: dashed ? `1.5px dashed ${color}` : `1.5px solid ${color}`,
      }}
    />
  );
}

function SubToggle({
  name,
  on,
  onToggle,
  disabled = false,
}: {
  name: string;
  on: boolean;
  onToggle: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className={cn('flex items-center gap-2.5 px-2 py-1.5 pl-9', disabled && 'opacity-45')}>
      <span className={cn('flex-1 text-[12.5px]', on && !disabled ? 'text-ink-2' : 'text-ink-3')}>{name}</span>
      <Switch
        checked={on}
        onCheckedChange={onToggle}
        disabled={disabled}
        aria-label={`Toggle ${name}`}
        className="cursor-pointer disabled:cursor-not-allowed"
      />
    </div>
  );
}

function GroupLabel({ children }: { children: string }) {
  return <p className="label-caps mt-4 mb-1 px-2 text-ink-3 first:mt-0">{children}</p>;
}

/** Honest live-count chip: amber when active, dim when zero so users can
 * tell a working-but-empty layer from a broken one. */
function CountChip({ count, label = 'active' }: { count: number; label?: string }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-chip px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums',
        count > 0 ? 'bg-amber-dim text-amber' : 'text-ink-3',
      )}
    >
      {count} {label}
    </span>
  );
}

const RANK: Record<FreshnessState, number> = { stale: 3, aging: 2, unknown: 1, fresh: 0 };

export default function LayerPanel(props: LayerPanelProps) {
  const { layers, onLayersChange, data, radar, day, onDayChange, mode } = props;
  const now = useNow(30_000);
  const set = <K extends keyof LiveLayers>(key: K, value: LiveLayers[K]) =>
    onLayersChange({ ...layers, [key]: value });
  // Effective per-mode layer enables for THIS mode (v11 Wave 2C) — RADAR
  // reads its own layer state; other modes read per-mode persisted choices
  // over their mode-appropriate defaults.
  const overlays: OverlayState =
    props.overlays ??
    effectiveOverlays(mode, {
      radar: layers.radar,
      cat: layers.cat,
      torn: layers.torn,
      hail: layers.hail,
      wind: layers.wind,
      watches: layers.watches,
      warnings: layers.warnings,
      mcd: layers.mcd,
      sps: layers.sps,
      probsevere: layers.probsevere,
      lsr: layers.lsr,
    });
  const onOverlay = (key: LayerPrefKey, v: boolean | number) =>
    props.onOverlayChange ? props.onOverlayChange(key, v) : set(key, v);

  // Worst layer state for the header summary chip (live.md §3).
  const chipSpecs: RowChipSpec[] = [
    { source: 'IEM', lastOk: radar.newestFrameAt, cadenceSec: CADENCE.iemRadar },
    { source: 'SPC', lastOk: data.catFetchedAt, cadenceSec: CADENCE.spcOutlook, stale: data.catStale },
    { source: 'NWS', lastOk: data.warningsFetchedAt, cadenceSec: CADENCE.nwsAlerts, stale: data.warningsStale },
    { source: 'PS', lastOk: data.psFetchedAt, cadenceSec: CADENCE.probSevere, stale: data.psStale },
  ];
  const worst = chipSpecs.reduce((a, b) =>
    RANK[computeFreshness({ lastOk: b.lastOk, cadenceSec: b.cadenceSec, stale: b.stale }, now)] >
    RANK[computeFreshness({ lastOk: a.lastOk, cadenceSec: a.cadenceSec, stale: a.stale }, now)]
      ? b
      : a,
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
        <span className="label-caps text-ink-2">Layers</span>
        <FreshnessChip source={worst.source} lastOk={worst.lastOk} cadenceSec={worst.cadenceSec} stale={worst.stale} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        {/* Mode-contextual controls (v11 Wave 1B): ONLY the active mode's
            section renders here, plus the always-present MAP section below.
            The modes themselves swap via the always-visible mode bar. */}
        {mode === 'nadocast' && (
          <>
            <GroupLabel>Nadocast</GroupLabel>
            <NadocastPanel />
          </>
        )}

        {mode === 'models' && (
          <ModelPanel
            model={props.model}
            onModelChange={props.onModelChange}
            runToken={props.modelRunToken}
            onRunChange={props.onModelRunChange}
            opacity={props.modelOpacity}
            onOpacityChange={props.onModelOpacity}
            data={data}
            contactAt={props.modelContactAt}
            frameFailed={props.modelFrameFailed}
          />
        )}

        {mode === 'satellite' && (
          <SatellitePanel
            sat={props.sat}
            onSatChange={props.onSatChange}
            glm={props.satGlm}
            onGlmChange={props.onSatGlm}
            stale={props.satStale}
            failed={props.satFailed}
            dropped={props.satDropped}
            fetchedAt={props.satFetchedAt}
          />
        )}

        {mode === 'obs' && (
          <>
            <GroupLabel>Observed</GroupLabel>
            <ObsPanel
              obs={props.obs}
              onObsChange={props.onObsChange}
              opacity={layers.radarOpacity}
              onOpacityChange={(v) => onOverlay('radarOpacity', v)}
              backdrop={props.obsBackdrop}
              onBackdropChange={props.onObsBackdrop}
              contactAt={radar.newestFrameAt}
            />

            <GroupLabel>Reports</GroupLabel>
            <LayerRow
              swatch={<Swatch color={LSR_COLORS.tornado} />}
              name="Local storm reports"
              chip={{ source: 'IEM', lastOk: data.lsrFetchedAt, cadenceSec: CADENCE.lsr, stale: data.lsrStale }}
              trailing={<CountChip count={data.lsrFc?.features.length ?? 0} label="24h" />}
              on={overlays.lsr}
              onToggle={(v) => onOverlay('lsr', v)}
              hint="Local storm reports relayed by NWS offices (IEM mirror), past 24 h."
            />
            <p className="px-2 pt-0.5 pb-1 pl-9 text-[11px] text-ink-3">
              Ground truth past 24 h — <span style={{ color: LSR_COLORS.tornado }}>tornado</span>
              {' · '}<span style={{ color: LSR_COLORS.wind }}>wind</span>
              {' · '}<span style={{ color: LSR_COLORS.hail }}>hail</span>
              {' · '}<span style={{ color: LSR_COLORS.flood }}>flood/rain</span>
              {' · '}<span style={{ color: LSR_COLORS.other }}>other</span>
            </p>
          </>
        )}

        {mode === 'soundings' && (
          <p className="px-2 pt-2 text-[12px] leading-snug text-ink-3">
            Upper-air stations are on the map — click one for its observed sounding
            (balloons launch 00Z/12Z), then pick any recent cycle from the list.
          </p>
        )}

        {mode === 'radar' && (
          <>
            <GroupLabel>Radar</GroupLabel>
            <RadarSourcePicker
              source={props.radarSource}
              onChange={props.onRadarSourceChange}
              l2Cuts={props.l2TiltCuts}
              l2Products={props.l2Products}
              tilt={props.l2Tilt}
              onTiltChange={props.onL2TiltChange}
            />
            <LayerRow
              swatch={<Swatch color={THREAT.severe} />}
              name={
                props.radarSource.kind === 'national'
                  ? NATIONAL_PRODUCT_META[props.radarSource.product].label
                  : `${props.radarSource.site} · ${props.radarSource.product}`
              }
              chip={{ source: 'IEM', lastOk: radar.newestFrameAt, cadenceSec: CADENCE.iemRadar }}
              on={layers.radar}
              onToggle={(v) => set('radar', v)}
              hint={radarProductMeta(props.radarSource).sub}
              expandable
            >
              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 flex justify-between text-[11px] text-ink-3">
                    <span>Opacity</span>
                    <span className="font-mono">{Math.round(layers.radarOpacity * 100)}%</span>
                  </div>
                  <Slider
                    value={[layers.radarOpacity * 100]}
                    min={30}
                    max={100}
                    step={5}
                    onValueChange={([v]) => set('radarOpacity', (v ?? 95) / 100)}
                    aria-label="Radar opacity"
                    className="cursor-pointer"
                  />
                </div>
              </div>
            </LayerRow>
            <SubToggle
              name="Loop"
              on={props.loopEnabled}
              onToggle={props.onLoopEnabled}
              disabled={!radarProductMeta(props.radarSource).loop}
            />
            {/* 230 km WSR-88D range rings + site id labels (zoom ≥5);
                clicking a ring selects that site. */}
            <SubToggle
              name="Site coverage rings"
              on={props.coverageRings}
              onToggle={props.onCoverageRings}
            />
            {/* Loop span presets — the USCOMP mosaic is honest ≥10.5 h deep,
                so longer spans use a coarser stride instead of more frames. */}
            <div
              className={cn(
                'flex gap-1 px-2 pb-1 pl-9',
                !radarProductMeta(props.radarSource).loop && 'pointer-events-none opacity-45',
              )}
              role="radiogroup"
              aria-label="Loop span"
            >
              {LOOP_SPAN_IDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={props.loopSpan === s}
                  disabled={!radarProductMeta(props.radarSource).loop}
                  title={`${LOOP_SPANS[s].count} frames · ${LOOP_SPANS[s].strideMin}-min stride`}
                  onClick={() => props.onLoopSpanChange(s)}
                  className={cn(
                    'h-7 flex-1 cursor-pointer rounded-chip border font-mono text-[11.5px] transition-colors duration-150 disabled:cursor-not-allowed',
                    props.loopSpan === s
                      ? 'border-amber bg-amber-dim text-amber'
                      : 'border-line text-ink-3 hover:text-ink-2',
                  )}
                >
                  {LOOP_SPANS[s].label}
                </button>
              ))}
            </div>

            <GroupLabel>Outlooks</GroupLabel>
        {/* Day 1/2/3 selector (spec B3) — same segmented pattern as loop speed */}
        <div className="flex gap-1 px-2 pt-1 pb-1.5" role="tablist" aria-label="Outlook day">
          {([1, 2, 3] as const).map((d) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={day === d}
              onClick={() => onDayChange(d)}
              className={cn(
                'h-7 flex-1 cursor-pointer rounded-chip border font-mono text-[12px] transition-colors duration-150',
                day === d
                  ? 'border-amber bg-amber-dim text-amber'
                  : 'border-line text-ink-3 hover:text-ink-2',
              )}
            >
              Day {d}
            </button>
          ))}
        </div>
        <LayerRow
          swatch={<Swatch color={SPC_CAT_COLORS.MRGL} />}
          name={`Day ${day} categorical`}
          chip={{ source: 'SPC', lastOk: data.catFetchedAt, cadenceSec: CADENCE.spcOutlook, stale: data.catStale }}
          on={layers.cat}
          onToggle={(v) => set('cat', v)}
          hint={`SPC categorical severe-thunderstorm risk for Day ${day} (Marginal → High).`}
        />
        {/* Probabilistic hazard contours are day-1-only SPC products */}
        <SubToggle name="Tornado prob" on={layers.torn} onToggle={(v) => set('torn', v)} disabled={day !== 1} />
        <SubToggle name="Hail prob" on={layers.hail} onToggle={(v) => set('hail', v)} disabled={day !== 1} />
        <SubToggle name="Wind prob" on={layers.wind} onToggle={(v) => set('wind', v)} disabled={day !== 1} />
        {day !== 1 && (
          <p className="px-2 pt-0.5 pb-1 pl-9 text-[11px] text-ink-3">probabilities are day-1 only</p>
        )}
        <LayerRow
          swatch={<Swatch color={THREAT.accent} dashed />}
          name="Mesoscale discussions"
          chip={{ source: 'SPC', lastOk: data.mcdFetchedAt, cadenceSec: CADENCE.spcOutlook, stale: data.mcdStale }}
          trailing={<CountChip count={data.mcdFc.features.length} />}
          on={layers.mcd}
          onToggle={(v) => set('mcd', v)}
        />

        <GroupLabel>Alerts</GroupLabel>
        <LayerRow
          swatch={<Swatch color={THREAT.tornado} />}
          name="Warnings"
          chip={{ source: 'NWS', lastOk: data.warningsFetchedAt, cadenceSec: CADENCE.nwsAlerts, stale: data.warningsStale }}
          trailing={<CountChip count={data.warningsFc.features.length} />}
          on={layers.warnings}
          onToggle={(v) => set('warnings', v)}
          hint="Active NWS warning polygons — tornado, severe thunderstorm, flash flood and more."
        />
        <SubToggle name="Watches" on={layers.watches} onToggle={(v) => set('watches', v)} />
        <LayerRow
          swatch={<Swatch color="#D8C89A" dashed />}
          name="Special weather statements"
          chip={{ source: 'IEM', lastOk: data.spsFetchedAt, cadenceSec: CADENCE.sps, stale: data.spsStale }}
          trailing={<CountChip count={data.spsFc.features.length} />}
          on={layers.sps}
          onToggle={(v) => set('sps', v)}
        />

        <GroupLabel>Storms</GroupLabel>
        <LayerRow
          swatch={<Swatch color="#E2674A" />}
          name="ProbSevere objects"
          chip={{ source: 'PS', lastOk: data.psFetchedAt, cadenceSec: CADENCE.probSevere, stale: data.psStale }}
          trailing={
            <CountChip
              count={data.psFc?.features.filter((f) => f.properties?.__show === true).length ?? 0}
            />
          }
          on={layers.probsevere}
          onToggle={(v) => set('probsevere', v)}
          hint="Experimental NWS object guidance: per-storm probabilities of tornado / severe hail / wind in the next 60 min."
        />
        <p className="px-2 pt-0.5 pb-1 pl-9 text-[11px] text-ink-3">
          Storm objects — % = severe probability next 60 min
        </p>
          </>
        )}

        {/* OVERLAYS (v11 Wave 2C): non-RADAR modes default to a clean map;
            this collapsed section is the opt-in for the radar-family
            overlays ("unless you want to"). Choices persist per mode. */}
        {mode !== 'radar' && (
          <OverlaysSection overlays={overlays} onOverlayChange={onOverlay} day={day} />
        )}

        <GroupLabel>Map</GroupLabel>
        <div className="flex gap-1 px-2 pt-1" role="radiogroup" aria-label="Basemap">
          {(
            [
              ['dark', 'Dark'],
              ['satellite', 'Satellite'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={props.basemap === id}
              onClick={() => props.onBasemapChange(id)}
              className={cn(
                'h-7 flex-1 cursor-pointer rounded-chip border text-[12px] font-medium transition-colors duration-150',
                props.basemap === id
                  ? 'border-amber bg-amber-dim text-amber'
                  : 'border-line text-ink-3 hover:text-ink-2',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="px-2 pt-1 pb-1 text-[11px] text-ink-3">
          {props.basemap === 'satellite' ? 'Esri World Imagery' : 'CARTO dark · OpenStreetMap'}
        </p>

        <DisplaySettings
          labelsVisible={props.labelsVisible}
          onLabelsVisible={props.onLabelsVisible}
          reducedClutter={props.reducedClutter}
          onReducedClutter={props.onReducedClutter}
        />

        {/* Keyboard-shortcut hint (Live page only) — the TRUE bottom of the
            panel content, after every section (v11 Wave 2C: it used to be a
            pinned footer that read as mid-panel above the sounding card). */}
        <div className="mt-4 border-t border-line px-2 pt-2">
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-[10.5px] text-ink-3">
            <span
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-line text-[10px] text-ink-2"
              aria-hidden
            >
              ?
            </span>
            <span><Kbd>r</Kbd> radar</span>
            <span><Kbd>m</Kbd> models</span>
            <span><Kbd>s</Kbd> satellite</span>
            <span><Kbd>o</Kbd> obs</span>
            <span><Kbd>u</Kbd> soundings</span>
            <span><Kbd>d</Kbd> nadocast</span>
            <span><Kbd>l</Kbd> layers</span>
            <span><Kbd>[</Kbd><Kbd>]</Kbd> frames</span>
            <span><Kbd>1–3</Kbd> day</span>
            <span><Kbd>n</Kbd> north</span>
            <span><Kbd>v</Kbd> split</span>
            <span><Kbd>space</Kbd> play</span>
          </p>
        </div>
      </div>
    </div>
  );
}

/** Tiny mono key cap for the shortcut hint footer. */
function Kbd({ children }: { children: string }) {
  return (
    <kbd className="rounded-[4px] border border-line bg-ground-2 px-1 py-px text-[10px] text-ink-2">
      {children}
    </kbd>
  );
}

// ---------------------------------------------------------- radar picker

/** National-vs-site segmented control + per-mode product/site selection,
 * the Wave-3B product tree, and the per-product TILT selector fed by the
 * engine's decoded cut metadata. */
function RadarSourcePicker({
  source,
  onChange,
  l2Cuts,
  l2Products,
  tilt,
  onTiltChange,
}: {
  source: RadarSource;
  onChange: (next: RadarSource) => void;
  /** One TILT entry per unique elevation ANGLE, each mapped to the cut
   * carrying the ACTIVE product (split-cut VCP dedupe, l2.ts); null →
   * engine not ready (tilt row hidden). */
  l2Cuts?: L2TiltAngle[] | null;
  /** Product → available cut map (greys nothing, but tooltips honestly). */
  l2Products?: Partial<Record<L2ProductId, number[]>> | null;
  tilt?: number;
  onTiltChange?: (tilt: number) => void;
}) {
  const savedLocation = useSavedLocation();
  // Remember each mode's last selection so flipping modes doesn't lose it.
  const [lastNational, setLastNational] = useState(source.kind === 'national' ? source.product : 'n0q');
  const [lastSite, setLastSite] = useState<{ site: string; product: (typeof SITE_PRODUCTS)[number] }>(
    source.kind === 'site' ? { site: source.site, product: source.product } : { site: 'KOHX', product: 'ref' },
  );
  const [query, setQuery] = useState('');
  const mode = source.kind;

  const matches = useMemo(() => filterSites(query).slice(0, 40), [query]);

  const switchMode = (next: 'national' | 'site') => {
    if (next === mode) return;
    if (mode === 'national') setLastNational(source.product);
    else setLastSite({ site: source.site, product: source.product });
    onChange(
      next === 'national'
        ? { kind: 'national', product: lastNational }
        : { kind: 'site', site: lastSite.site, product: lastSite.product },
    );
  };

  return (
    <div className="px-2 pt-1 pb-2">
      {/* Mode segmented control */}
      <div className="mb-2 flex gap-1" role="tablist" aria-label="Radar mode">
        {(
          [
            ['national', 'National'],
            ['site', 'Radar site'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => switchMode(m)}
            className={cn(
              'h-7 flex-1 cursor-pointer rounded-chip border text-[12px] font-medium transition-colors duration-150',
              mode === m ? 'border-amber bg-amber-dim text-amber' : 'border-line text-ink-3 hover:text-ink-2',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === 'national' ? (
        <div className="space-y-0.5" role="radiogroup" aria-label="National radar product">
          <p className="label-caps px-2 pb-1 text-ink-3">National</p>
          {/* RADAR-mode national picker = the animated n0q mosaic only; the
              MRMS/echo-tops products live in OBS mode (v11 Wave 1B). */}
          {RADAR_NATIONAL_PRODUCTS.map((p) => {
            const meta = NATIONAL_PRODUCT_META[p];
            const active = source.kind === 'national' && source.product === p;
            return (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setLastNational(p);
                  onChange({ kind: 'national', product: p });
                }}
                className={cn(
                  'flex w-full cursor-pointer items-baseline gap-2 rounded-chip px-2 py-1.5 text-left transition-colors duration-150',
                  active ? 'bg-amber-dim' : 'hover:bg-ground-2',
                )}
              >
                <span className={cn('text-[12.5px] font-medium', active ? 'text-amber' : 'text-ink-2')}>
                  {meta.label}
                </span>
                <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-3">{meta.sub}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-1.5">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search site, city, state…"
              aria-label="Search radar sites"
              className="h-8 min-w-0 flex-1 rounded-chip border border-line bg-ground-2 px-2.5 text-[12.5px] text-ink-1 placeholder:text-ink-3 focus:border-amber focus:outline-none"
            />
            <button
              type="button"
              disabled={!savedLocation}
              title={savedLocation ? `Nearest to ${savedLocation.name}` : 'Set a location first'}
              onClick={() => {
                if (!savedLocation) return;
                const s = nearestSite(savedLocation.lat, savedLocation.lon);
                if (s && source.kind === 'site') onChange({ ...source, site: s.id4 });
              }}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-chip border border-line px-2.5 text-[12px] text-ink-2 transition-colors duration-150 hover:text-ink-1 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <LocateFixed className="size-3.5" aria-hidden />
              Nearest
            </button>
          </div>
          {/* Site list — ~8 rows, scrollable */}
          <div className="max-h-[232px] overflow-y-auto rounded-chip border border-line" role="listbox" aria-label="Radar sites">
            {matches.map((s) => {
              const active = source.kind === 'site' && source.site === s.id4;
              return (
                <button
                  key={s.id4}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    if (source.kind !== 'site') return;
                    setLastSite({ site: s.id4, product: source.product });
                    onChange({ ...source, site: s.id4 });
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-baseline gap-2 px-2.5 py-1.5 text-left transition-colors duration-150',
                    active ? 'bg-amber-dim' : 'hover:bg-ground-2',
                  )}
                >
                  <span className={cn('font-mono text-[12px] font-medium', active ? 'text-amber' : 'text-ink-1')}>
                    {s.id4}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-ink-2">{s.name}</span>
                  <span className="font-mono text-[11px] text-ink-3">{s.state}</span>
                </button>
              );
            })}
            {matches.length === 0 && (
              <p className="px-2.5 py-2 text-[12px] text-ink-3">No sites match “{query}”.</p>
            )}
          </div>
          {/* Product tree (WeatherFront-style: STANDARD / DUAL-POL groups),
              every product rendered by OUR Level-2 engine. */}
          {SITE_PRODUCT_GROUPS.map((g) => (
            <div key={g.id} className="space-y-0.5">
              <p className="label-caps px-2 text-ink-3">{g.label}</p>
              <div role="radiogroup" aria-label={`${g.label} site radar products`}>
                {g.products.map((p) => {
                  const meta = SITE_PRODUCT_META[p];
                  const active = source.kind === 'site' && source.product === p;
                  const unavailable = l2Products != null && l2Products[p] == null;
                  return (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      title={unavailable ? `${meta.sub} — not in the current volume yet` : meta.sub}
                      onClick={() => {
                        if (source.kind !== 'site') return;
                        setLastSite({ site: source.site, product: p });
                        onChange({ ...source, product: p });
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-baseline gap-2 rounded-chip px-2 py-1.5 text-left transition-colors duration-150',
                        active ? 'bg-amber-dim' : 'hover:bg-ground-2',
                      )}
                    >
                      <span className={cn('text-[12.5px] font-medium', active ? 'text-amber' : 'text-ink-2')}>
                        {meta.label}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-3">
                        {meta.unit}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <p className="text-[11px] text-ink-3">
            {source.kind === 'site' ? SITE_PRODUCT_META[source.product].sub : ''}
          </p>
          {/* TILT selector — ONE button per unique elevation ANGLE (split-cut
              VCPs scan some angles twice); each button requests the cut that
              carries the ACTIVE product, so velocity products never 404. */}
          {source.kind === 'site' && l2Cuts && l2Cuts.length > 0 && (
            <div className="space-y-1">
              <p className="label-caps px-2 text-ink-3">Tilt</p>
              <div className="flex flex-wrap gap-1 px-2" role="radiogroup" aria-label="Elevation tilt">
                {l2Cuts.map((a) => {
                  const active = tilt === a.cut;
                  return (
                    <button
                      key={a.angle}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onTiltChange?.(a.cut)}
                      className={cn(
                        'h-6 min-w-9 cursor-pointer rounded-chip border px-1.5 font-mono text-[11px] transition-colors duration-150',
                        active ? 'border-amber bg-amber-dim text-amber' : 'border-line text-ink-3 hover:text-ink-2',
                      )}
                    >
                      {elevationLabel(a.angle)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------- model preview

/** "RUN 03 Aug 14Z" from an ISO run timestamp. */
function formatRunChip(runAtIso: string): string {
  const d = new Date(runAtIso);
  if (Number.isNaN(d.getTime())) return 'RUN —';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `RUN ${day} ${MONTHS[d.getUTCMonth()]} ${hh}Z`;
}

/** MODEL tab: model picker, per-model field picker (dynamics + severe),
 * run picker/stale chips, opacity, and the COMPARE availability row. */
function ModelPanel({
  model,
  onModelChange,
  runToken,
  onRunChange,
  opacity,
  onOpacityChange,
  data,
  contactAt,
  frameFailed,
}: {
  model: ModelSelection | null;
  onModelChange: (next: ModelSelection | null) => void;
  runToken: string | null;
  onRunChange: (token: string | null) => void;
  opacity: number;
  onOpacityChange: (v: number) => void;
  data: LiveData;
  contactAt: Date | null;
  frameFailed: boolean;
}) {
  const active = model != null;
  // Remember the last selection so toggling the overlay off/on doesn't reset it.
  const [lastSel, setLastSel] = useState<ModelSelection>(model ?? DEFAULT_MODEL);
  if (model && model !== lastSel && (model.model !== lastSel.model || model.field !== lastSel.field)) {
    setLastSel(model);
  }
  const sel = model ?? lastSel;
  // Picking a model that doesn't serve the active field falls back to the
  // model's first served field (refc for the deterministic models, MSLP mean
  // for AIGEFS which carries no reflectivity) — no dead selections.
  const pickModel = (m: (typeof MODEL_IDS)[number]) =>
    onModelChange({ model: m, field: modelServesField(m, sel.field) ? sel.field : fieldsForModel(m)[0] });

  // Recent runs for the active model (TDS catalog, cached 10 min server-side)
  // — feeds the run picker. keepPreviousData avoids a flicker when switching
  // models; a failed list degrades to the static RUN chip.
  const runsQ = trpc.models.runs.useQuery(
    { model: sel.model },
    { enabled: active, refetchInterval: 600_000, retry: 1, placeholderData: keepPreviousData },
  );
  const runs = runsQ.data?.ok === true ? runsQ.data.runs : [];
  // The select's value: the requested run, else the run the server actually
  // resolved, else the newest listed run.
  const selectValue = runToken ?? data.modelRunToken ?? runs[0]?.token ?? '';

  return (
    <div className="px-2 pt-1 pb-2">
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="text-[13px] font-medium text-ink-1">Model overlay</span>
        <div className="flex items-center gap-2">
          {active && (
            <FreshnessChip
              source="TDS"
              lastOk={contactAt}
              cadenceSec={MODEL_CADENCE_SEC}
              stale={data.modelStale}
              className="hidden xl:inline-flex"
            />
          )}
          <Switch
            checked={active}
            onCheckedChange={(v) => onModelChange(v ? sel : null)}
            aria-label="Toggle model overlay"
            className="cursor-pointer"
          />
        </div>
      </div>

      <div className={cn('space-y-2.5', !active && 'pointer-events-none opacity-45')}>
        <div role="radiogroup" aria-label="Model">
          {MODEL_IDS.map((m) => {
            const spec = MODELS[m];
            const isActive = sel.model === m;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={isActive}
                onClick={() => pickModel(m)}
                className={cn(
                  'flex w-full cursor-pointer items-baseline gap-2 rounded-chip px-2 py-1.5 text-left transition-colors duration-150',
                  isActive ? 'bg-amber-dim' : 'hover:bg-ground-2',
                )}
              >
                <span className={cn('text-[12.5px] font-medium', isActive ? 'text-amber' : 'text-ink-2')}>
                  {spec.label}
                </span>
                <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-3">{spec.blurb}</span>
              </button>
            );
          })}
        </div>

        {/* Honesty chip for experimental guidance (AIGEFS — registry-driven
            via ModelSpec.honestyNote, v11 Wave 2B). */}
        {MODELS[sel.model].honestyNote && (
          <p className="rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] leading-snug text-amber">
            {MODELS[sel.model].honestyNote}
          </p>
        )}

        {/* Field picker — registry-driven: only fields the ACTIVE model
            actually serves render (no dead buttons), grouped dynamics /
            severe / ensemble spread. */}
        <div role="radiogroup" aria-label="Model field">
          {(['dynamics', 'severe', 'spread'] as const).map((group) => {
            const groupFields = fieldsInGroup(group).filter((f) => modelServesField(sel.model, f));
            if (groupFields.length === 0) return null;
            return (
              <div key={group} className="pb-1.5">
                <p className="label-caps px-1 pt-1 pb-1 text-ink-3">
                  {group === 'severe' ? 'Severe' : group === 'spread' ? 'Ensemble spread' : 'Dynamics'}
                </p>
                <div className="grid grid-cols-2 gap-1">
                  {groupFields.map((f) => {
                    const spec = FIELDS[f];
                    const isActive = sel.field === f;
                    return (
                      <button
                        key={f}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        title={spec.sub}
                        onClick={() => onModelChange({ ...sel, field: f })}
                        className={cn(
                          'h-8 cursor-pointer truncate rounded-chip border px-1 text-[11.5px] font-medium transition-colors duration-150',
                          isActive
                            ? 'border-amber bg-amber-dim text-amber'
                            : 'border-line text-ink-3 hover:text-ink-2',
                        )}
                      >
                        {spec.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* COMPARE — for the active field, which models serve it. Clicking a
            served model switches to it (keeping the field); ✕ marks models
            that don't carry it. */}
        <div className="flex flex-wrap items-center gap-1" aria-label="Models serving this field">
          <span className="label-caps pr-0.5 text-ink-3">Compare</span>
          {MODEL_IDS.map((m) => {
            const serves = modelServesField(m, sel.field);
            const isActive = sel.model === m;
            return (
              <button
                key={m}
                type="button"
                disabled={!serves}
                title={serves ? `Show ${FIELDS[sel.field].label} from ${MODELS[m].label}` : `${MODELS[m].label} does not serve this field`}
                onClick={() => serves && pickModel(m)}
                className={cn(
                  'h-6 cursor-pointer rounded-chip border px-1.5 font-mono text-[10.5px] transition-colors duration-150 disabled:cursor-not-allowed',
                  isActive
                    ? 'border-amber bg-amber-dim text-amber'
                    : serves
                      ? 'border-line text-ink-2 hover:text-ink-1'
                      : 'border-line/50 text-ink-3/50',
                )}
              >
                {MODELS[m].label} {serves ? '✓' : '✕'}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {runs.length > 0 ? (
            <label className="relative inline-flex items-center">
              <span className="sr-only">Model run</span>
              <select
                value={selectValue}
                onChange={(e) => {
                  const v = e.target.value;
                  // Picking the newest listed run = "latest" (no token pinned).
                  onRunChange(v === runs[0]?.token ? null : v);
                }}
                aria-label="Model run"
                className="h-7 cursor-pointer appearance-none rounded-chip border border-line bg-ground-2 py-0 pr-6 pl-2 font-mono text-[11px] text-ink-2 tabular-nums hover:text-ink-1 focus:border-amber focus:outline-none"
              >
                {/* A pinned run that has aged out of the list still shows so
                    the control never goes blank while the fallback resolves. */}
                {runToken && !runs.some((r) => r.token === runToken) && (
                  <option value={runToken}>RUN {formatRunToken(runToken)}</option>
                )}
                {runs.map((r, i) => (
                  <option key={r.token} value={r.token}>
                    RUN {formatRunToken(r.token)}
                    {i === 0 ? ' (LATEST)' : ''}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 size-3 text-ink-3" aria-hidden />
            </label>
          ) : (
            <span className="rounded-chip border border-line px-2 py-1 font-mono text-[11px] text-ink-2 tabular-nums">
              {data.modelRunAt ? formatRunChip(data.modelRunAt) : 'RUN —'}
            </span>
          )}
          {data.modelStale && (
            <span className="rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] text-amber">STALE RUN</span>
          )}
          {data.modelFailed && (
            <span className="rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] text-amber">
              MODEL DATA UNAVAILABLE
            </span>
          )}
          {frameFailed && !data.modelFailed && (
            <span className="rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] text-amber">
              THIS FRAME UNAVAILABLE UPSTREAM
            </span>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-[11px] text-ink-3">
            <span>Opacity</span>
            <span className="font-mono">{Math.round(opacity * 100)}%</span>
          </div>
          <Slider
            value={[opacity * 100]}
            min={30}
            max={100}
            step={5}
            onValueChange={([v]) => onOpacityChange((v ?? 70) / 100)}
            aria-label="Model opacity"
            className="cursor-pointer"
          />
        </div>
      </div>

    </div>
  );
}

// -------------------------------------------------------- observed products

/** OBS mode: MRMS Q2 precip + echo tops (moved out of the radar national
 * picker in v11 Wave 1B) — same tiles, same static-latest behavior. */
function ObsPanel({
  obs,
  onObsChange,
  opacity,
  onOpacityChange,
  backdrop,
  onBackdropChange,
  contactAt,
}: {
  obs: ObsProduct;
  onObsChange: (next: ObsProduct) => void;
  opacity: number; // 0.3–1
  onOpacityChange: (v: number) => void;
  backdrop: boolean;
  onBackdropChange: (v: boolean) => void;
  contactAt: Date | null;
}) {
  return (
    <div className="px-2 pt-1 pb-2">
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="text-[13px] font-medium text-ink-1">MRMS observations</span>
        <FreshnessChip
          source="IEM"
          lastOk={contactAt}
          cadenceSec={CADENCE.iemRadar}
          className="hidden xl:inline-flex"
        />
      </div>
      <div className="space-y-0.5" role="radiogroup" aria-label="Observed product">
        {OBS_PRODUCTS.map((p) => {
          const meta = NATIONAL_PRODUCT_META[p];
          const active = obs === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onObsChange(p)}
              className={cn(
                'flex w-full cursor-pointer items-baseline gap-2 rounded-chip px-2 py-1.5 text-left transition-colors duration-150',
                active ? 'bg-amber-dim' : 'hover:bg-ground-2',
              )}
            >
              <span className={cn('text-[12.5px] font-medium', active ? 'text-amber' : 'text-ink-2')}>
                {meta.label}
              </span>
              <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-3">{meta.sub}</span>
            </button>
          );
        })}
      </div>

      <div className="pt-2.5">
        <div className="mb-1.5 flex justify-between text-[11px] text-ink-3">
          <span>Opacity</span>
          <span className="font-mono">{Math.round(opacity * 100)}%</span>
        </div>
        <Slider
          value={[opacity * 100]}
          min={30}
          max={100}
          step={5}
          onValueChange={([v]) => onOpacityChange((v ?? 75) / 100)}
          aria-label="Observed product opacity"
          className="cursor-pointer"
        />
      </div>

      <div className="flex items-center justify-between gap-2 pt-2.5">
        <span className="text-[12.5px] text-ink-2">Composite reflectivity backdrop</span>
        <Switch
          checked={backdrop}
          onCheckedChange={onBackdropChange}
          aria-label="Toggle composite reflectivity backdrop"
          className="cursor-pointer"
        />
      </div>
      <p className="pt-1 text-[11px] leading-snug text-ink-3 italic">
        Static latest scans — the animated mosaic loop lives in RADAR mode.
      </p>
    </div>
  );
}

// --------------------------------------------------------- satellite panel

/** RealEarth scan cadence for the SSEC freshness chip (CONUS 5–10 min). */
const SAT_CADENCE_SEC = 300;

/** SATELLITE mode: GOES-East/West ABI picker (composite / RGB / bands),
 * sector picker, GLM lightning overlay, and the resolution honesty line. */
function SatellitePanel({
  sat,
  onSatChange,
  glm,
  onGlmChange,
  stale,
  failed,
  dropped,
  fetchedAt,
}: {
  sat: SatSelection;
  onSatChange: (next: SatSelection) => void;
  glm: boolean;
  onGlmChange: (v: boolean) => void;
  stale: boolean;
  failed: boolean;
  dropped: number;
  fetchedAt: Date | null;
}) {
  const product = SAT_PRODUCTS[sat.product];
  const productRow = (p: (typeof SAT_COMPOSITE_PRODUCTS)[number]) => {
    const active = sat.product === p.id;
    return (
      <button
        key={p.id}
        type="button"
        role="radio"
        aria-checked={active}
        onClick={() => onSatChange({ ...sat, product: p.id })}
        className={cn(
          'flex w-full cursor-pointer items-baseline gap-2 rounded-chip px-2 py-1.5 text-left transition-colors duration-150',
          active ? 'bg-amber-dim' : 'hover:bg-ground-2',
        )}
      >
        <span className={cn('text-[12.5px] font-medium', active ? 'text-amber' : 'text-ink-2')}>{p.label}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-3">{p.desc}</span>
      </button>
    );
  };

  return (
    <div className="px-2 pt-1 pb-2">
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="text-[13px] font-medium text-ink-1">Satellite imagery</span>
        <FreshnessChip
          source="SSEC"
          lastOk={fetchedAt}
          cadenceSec={SAT_CADENCE_SEC}
          stale={stale}
          className="hidden xl:inline-flex"
        />
      </div>
      {failed && (
        <p className="mb-2 rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] text-amber">
          SATELLITE TIMES UNAVAILABLE — SHOWING LATEST IMAGE
        </p>
      )}
      {dropped > 0 && (
        <p className="mb-2 rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] text-amber">
          {dropped} {dropped === 1 ? 'frame' : 'frames'} dropped (archive gaps)
        </p>
      )}

      <div className="flex gap-1 pb-1.5" role="radiogroup" aria-label="Satellite">
        {SAT_SATELLITES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={sat.sat === s}
            title={SAT_SATELLITE_META[s].blurb}
            onClick={() => onSatChange({ ...sat, sat: s })}
            className={cn(
              'h-7 flex-1 cursor-pointer rounded-chip border text-[12px] font-medium transition-colors duration-150',
              sat.sat === s ? 'border-amber bg-amber-dim text-amber' : 'border-line text-ink-3 hover:text-ink-2',
            )}
          >
            {SAT_SATELLITE_META[s].label}
          </button>
        ))}
      </div>

      <div className="flex gap-1 pb-2" role="radiogroup" aria-label="Sector">
        {SAT_SECTORS.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={sat.sector === s}
            title={SAT_SECTOR_META[s].blurb}
            onClick={() => onSatChange({ ...sat, sector: s })}
            className={cn(
              'h-7 flex-1 cursor-pointer rounded-chip border font-mono text-[11px] transition-colors duration-150',
              sat.sector === s ? 'border-amber bg-amber-dim text-amber' : 'border-line text-ink-3 hover:text-ink-2',
            )}
          >
            {SAT_SECTOR_META[s].label}
          </button>
        ))}
      </div>

      <div role="radiogroup" aria-label="Satellite product">
        <p className="label-caps px-2 pb-1 text-ink-3">Composite</p>
        <div className="space-y-0.5">{SAT_COMPOSITE_PRODUCTS.map(productRow)}</div>
        <p className="label-caps px-2 pt-2 pb-1 text-ink-3">RGB</p>
        <div className="space-y-0.5">{SAT_RGB_PRODUCTS.map(productRow)}</div>
        <p className="label-caps px-2 pt-2 pb-1 text-ink-3">ABI bands</p>
        <div className="grid grid-cols-2 gap-1">
          {SAT_BANDS.map((b) => {
            const active = sat.product === b.id;
            return (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={b.label}
                onClick={() => onSatChange({ ...sat, product: b.id })}
                className={cn(
                  'h-8 cursor-pointer truncate rounded-chip border px-1.5 text-[11px] font-medium transition-colors duration-150',
                  active ? 'border-amber bg-amber-dim text-amber' : 'border-line text-ink-3 hover:text-ink-2',
                )}
              >
                {b.id.replace('BAND0', 'B').replace('BAND', 'B')} · {b.label.replace(/ [\d.]+µm$/, '')}
              </button>
            );
          })}
        </div>
      </div>

      {/* Product description line under the picker. */}
      {product && <p className="pt-2 text-[11px] leading-snug text-ink-2">{product.desc}</p>}

      <div className="flex items-center justify-between gap-2 pt-2.5">
        <span className="text-[12.5px] text-ink-2">GLM lightning overlay</span>
        <Switch
          checked={glm}
          onCheckedChange={onGlmChange}
          aria-label="Toggle GLM lightning overlay"
          className="cursor-pointer"
        />
      </div>

      <p className="pt-2 text-[11px] leading-snug text-ink-3 italic">
        Geostationary ~2 km pixels — zoom capped at 7. Mesoscale sectors scan every 60 s.
      </p>
      <p className="pt-1 text-[11px] text-ink-3">Imagery: {SAT_ATTRIBUTION}</p>
    </div>
  );
}

/** The radar-family toggles the OVERLAYS section lists (the full persisted
 * per-mode set also covers `radar`/`lsr`/`radarOpacity`, which stay owned by
 * their own mode sections — they're excluded from the active-count chip). */
const OVERLAY_SECTION_KEYS = [
  'cat',
  'torn',
  'hail',
  'wind',
  'watches',
  'warnings',
  'mcd',
  'sps',
  'probsevere',
] as const;

/** Collapsed OVERLAYS section for non-RADAR modes (v11 Wave 2C) — opt-in
 * toggles for the radar-family overlays, persisted per mode by the owner. */
function OverlaysSection({
  overlays,
  onOverlayChange,
  day,
}: {
  overlays: OverlayState;
  onOverlayChange: (key: LayerPrefKey, v: boolean | number) => void;
  day: 1 | 2 | 3;
}) {
  const [open, setOpen] = useState(false);
  const activeCount = OVERLAY_SECTION_KEYS.filter((k) => overlays[k]).length;
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between rounded-chip px-2 py-2 transition-colors duration-150 hover:bg-ground-2"
      >
        <span className="label-caps text-ink-3">
          Overlays
          {activeCount > 0 && <span className="ml-1.5 font-mono text-[10px] text-amber">{activeCount}</span>}
        </span>
        <ChevronDown className={cn('size-3.5 text-ink-3 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="border-t border-line pt-1">
          <p className="px-2 pt-1 pb-0.5 pl-9 text-[11px] text-ink-3">
            Radar-mode layers, off here by default — saved for this mode only.
          </p>
          <SubToggle name={`Day ${day} categorical outlook`} on={overlays.cat} onToggle={(v) => onOverlayChange('cat', v)} />
          <SubToggle name="Tornado prob" on={overlays.torn} onToggle={(v) => onOverlayChange('torn', v)} disabled={day !== 1} />
          <SubToggle name="Hail prob" on={overlays.hail} onToggle={(v) => onOverlayChange('hail', v)} disabled={day !== 1} />
          <SubToggle name="Wind prob" on={overlays.wind} onToggle={(v) => onOverlayChange('wind', v)} disabled={day !== 1} />
          <SubToggle name="Watches" on={overlays.watches} onToggle={(v) => onOverlayChange('watches', v)} />
          <SubToggle name="Warnings" on={overlays.warnings} onToggle={(v) => onOverlayChange('warnings', v)} />
          <SubToggle name="Mesoscale discussions" on={overlays.mcd} onToggle={(v) => onOverlayChange('mcd', v)} />
          <SubToggle name="Special weather statements" on={overlays.sps} onToggle={(v) => onOverlayChange('sps', v)} />
          <SubToggle name="ProbSevere objects" on={overlays.probsevere} onToggle={(v) => onOverlayChange('probsevere', v)} />
        </div>
      )}
    </div>
  );
}

function DisplaySettings({  labelsVisible,
  onLabelsVisible,
  reducedClutter,
  onReducedClutter,
}: {
  labelsVisible: boolean;
  onLabelsVisible: (v: boolean) => void;
  reducedClutter: boolean;
  onReducedClutter: (v: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between rounded-chip px-2 py-2 transition-colors duration-150 hover:bg-ground-2"
      >
        <span className="label-caps text-ink-3">Display</span>
        <ChevronDown className={cn('size-3.5 text-ink-3 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="border-t border-line pt-1">
          <SubToggle name="Basemap labels" on={labelsVisible} onToggle={onLabelsVisible} />
          <SubToggle name="Reduced clutter" on={reducedClutter} onToggle={onReducedClutter} />
        </div>
      )}
    </div>
  );
}
