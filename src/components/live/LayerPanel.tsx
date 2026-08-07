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
import { useExplain } from '@/components/ExplainDrawer';
import { CADENCE, computeFreshness } from '@/lib/freshness';
import type { FreshnessState } from '@/lib/freshness';
import { useNow } from '@/hooks/useNow';
import { useSavedLocation } from '@/hooks/useSavedLocation';
import { SPC_CAT_COLORS, THREAT } from '@/lib/map-utils';
import {
  NATIONAL_PRODUCT_META,
  NATIONAL_PRODUCTS,
  SITE_PRODUCT_META,
  SITE_PRODUCTS,
  filterSites,
  nearestSite,
  radarProductMeta,
} from '@/lib/radar';
import type { RadarSource } from '@/lib/radar';
import { cn } from '@/lib/utils';
import type { LiveData, LiveLayers } from './useLiveData';

export interface RadarControlState {
  playing: boolean;
  speed: number; // 0.5 | 1 | 2
  frameCount: number;
  active: number;
  newestFrameAt: Date | null;
}

export interface LayerPanelProps {
  layers: LiveLayers;
  onLayersChange: (next: LiveLayers) => void;
  data: LiveData;
  radar: RadarControlState;
  onRadarChange: (patch: Partial<Pick<RadarControlState, 'playing' | 'speed' | 'active'>>) => void;
  /** Active radar product/site selection (drives the map raster source). */
  radarSource: RadarSource;
  onRadarSourceChange: (next: RadarSource) => void;
  labelsVisible: boolean;
  onLabelsVisible: (v: boolean) => void;
  reducedClutter: boolean;
  onReducedClutter: (v: boolean) => void;
  /** SPC outlook day tab (spec B3) — drives the categorical layer. */
  day: 1 | 2 | 3;
  onDayChange: (day: 1 | 2 | 3) => void;
}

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
  explainId,
  explainContext,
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
  /** teaching-hooks id for the trailing "?" affordance (live.md §3). */
  explainId?: string;
  explainContext?: string;
  expandable?: boolean;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const { openExplain } = useExplain();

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
        {explainId && (
          <button
            type="button"
            aria-label={`Explain ${name}`}
            onClick={() =>
              openExplain({
                hookId: explainId,
                contextLabel: explainContext,
                sourceLabel: chip?.source,
                lastOk: chip?.lastOk ? String(chip.lastOk) : null,
                cadenceSec: chip?.cadenceSec,
              })
            }
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:text-amber"
          >
            <HelpCircle className="size-3.5" aria-hidden />
          </button>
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
  const { layers, onLayersChange, data, radar, onRadarChange, day, onDayChange } = props;
  const now = useNow(30_000);
  const set = <K extends keyof LiveLayers>(key: K, value: LiveLayers[K]) =>
    onLayersChange({ ...layers, [key]: value });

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
        <GroupLabel>Radar</GroupLabel>
        <RadarSourcePicker
          source={props.radarSource}
          onChange={props.onRadarSourceChange}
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
          explainId="radar.base"
          explainContext={radarProductMeta(props.radarSource).sub}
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
                min={25}
                max={100}
                step={5}
                onValueChange={([v]) => set('radarOpacity', (v ?? 75) / 100)}
                aria-label="Radar opacity"
                className="cursor-pointer"
              />
            </div>
            {radarProductMeta(props.radarSource).loop && (
              <>
                <div>
                  <div className="mb-1.5 flex justify-between text-[11px] text-ink-3">
                    <span>Loop speed</span>
                    <span className="font-mono">{radar.frameCount} frames</span>
                  </div>
                  <div className="flex gap-1">
                    {[0.5, 1, 2].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => onRadarChange({ speed: s })}
                        aria-pressed={radar.speed === s}
                        className={cn(
                          'h-7 flex-1 cursor-pointer rounded-chip border font-mono text-[12px] transition-colors duration-150',
                          radar.speed === s
                            ? 'border-amber bg-amber-dim text-amber'
                            : 'border-line text-ink-3 hover:text-ink-2',
                        )}
                      >
                        {s}×
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] text-ink-3">Frame scrubber</div>
                  <Slider
                    value={[radar.active]}
                    min={0}
                    max={Math.max(0, radar.frameCount - 1)}
                    step={1}
                    onValueChange={([v]) => onRadarChange({ active: v ?? 0 })}
                    aria-label="Radar frame"
                    className="cursor-pointer"
                  />
                </div>
              </>
            )}
          </div>
        </LayerRow>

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
          explainId="outlook.cat"
          explainContext={`SPC Day ${day} convective outlook`}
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
          explainId="alert.Tornado Warning"
          explainContext="NWS warning polygons"
        />
        <SubToggle name="Watches" on={layers.watches} onToggle={(v) => set('watches', v)} />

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
          explainId="probsevere.probtor"
          explainContext="ProbSevere storm objects"
        />
        <p className="px-2 pt-0.5 pb-1 pl-9 text-[11px] text-ink-3">
          Storm objects — % = severe probability next 60 min
        </p>

        <DisplaySettings
          labelsVisible={props.labelsVisible}
          onLabelsVisible={props.onLabelsVisible}
          reducedClutter={props.reducedClutter}
          onReducedClutter={props.onReducedClutter}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------- radar picker

/** National-vs-site segmented control + per-mode product/site selection. */
function RadarSourcePicker({
  source,
  onChange,
}: {
  source: RadarSource;
  onChange: (next: RadarSource) => void;
}) {
  const savedLocation = useSavedLocation();
  // Remember each mode's last selection so flipping modes doesn't lose it.
  const [lastNational, setLastNational] = useState(source.kind === 'national' ? source.product : 'n0q');
  const [lastSite, setLastSite] = useState<{ site: string; product: (typeof SITE_PRODUCTS)[number] }>(
    source.kind === 'site' ? { site: source.site, product: source.product } : { site: 'KOHX', product: 'N0Q' },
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
          {NATIONAL_PRODUCTS.map((p) => {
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
          {/* Product chips */}
          <div className="flex gap-1" role="radiogroup" aria-label="Site radar product">
            {SITE_PRODUCTS.map((p) => {
              const active = source.kind === 'site' && source.product === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={SITE_PRODUCT_META[p].sub}
                  onClick={() => {
                    if (source.kind !== 'site') return;
                    setLastSite({ site: source.site, product: p });
                    onChange({ ...source, product: p });
                  }}
                  className={cn(
                    'h-7 flex-1 cursor-pointer rounded-chip border font-mono text-[11.5px] transition-colors duration-150',
                    active ? 'border-amber bg-amber-dim text-amber' : 'border-line text-ink-3 hover:text-ink-2',
                  )}
                >
                  {p}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-ink-3">
            {source.kind === 'site' ? SITE_PRODUCT_META[source.product].sub : ''}
          </p>
        </div>
      )}
    </div>
  );
}

function DisplaySettings({
  labelsVisible,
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
