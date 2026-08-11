// Legend (live.md §4) — collapsible card, bottom-left above attribution on
// desktop; embedded as a tab inside the mobile layer sheet. Open state
// persists to localStorage.

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SPC_CAT_COLORS, SPC_PROB_COLORS, THREAT } from '@/lib/map-utils';
import type { LiveMode } from '@/lib/map-utils';
import type { OverlayState } from '@/lib/overlays';
import { NATIONAL_PRODUCT_META, radarProductMeta } from '@/lib/radar';
import type { ObsProduct, RadarSource } from '@/lib/radar';
import { FIELDS, MODELS, fieldRange, modelLegendUrl } from '@/lib/models';
import type { ModelSelection } from '@/lib/models';
import { cn } from '@/lib/utils';

const LEGEND_KEY = 'updraft:live-legend-open';

const OUTLOOK_ROWS: Array<{ key: keyof typeof SPC_CAT_COLORS; name: string; line: string }> = [
  { key: 'MRGL', name: 'Marginal', line: 'Isolated severe storms possible' },
  { key: 'SLGT', name: 'Slight', line: 'Scattered severe storms possible' },
  { key: 'ENH', name: 'Enhanced', line: 'Numerous severe storms possible' },
  { key: 'MDT', name: 'Moderate', line: 'Widespread severe storms likely' },
  { key: 'HIGH', name: 'High', line: 'Major severe outbreak expected' },
];

const WARNING_ROWS: Array<{ name: string; color: string }> = [
  { name: 'Tornado Warning', color: '#E5484D' },
  { name: 'Severe T-storm Warning', color: '#F2A93B' },
  { name: 'Flash Flood Warning', color: '#22E06E' },
  { name: 'Other warnings', color: '#7FA8C9' },
  // Watch hues match SPC's own watch product (WW kmz styles).
  { name: 'Tornado Watch', color: '#FF0000' },
  { name: 'Severe T-storm Watch', color: '#0000FF' },
  { name: 'Mesoscale discussion', color: THREAT.accent },
  { name: 'Special weather statement', color: '#D8C89A' },
];

/** NADOCAST tornado-probability ramp (NADOCAST mode legend) — the plot's
 * own contour levels, reusing the SPC tornado-prob percent steps + hues. */
const NADOCAST_PROB_STEPS: Array<{ pct: number; color: string }> = Object.entries(
  SPC_PROB_COLORS.torn,
).map(([pct, color]) => ({ pct: Number(pct), color }));

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="label-caps mt-3 mb-1.5 text-ink-3 first:mt-0">{children}</p>;
}

/** Radar legend follows the ACTIVE product: reflectivity dBZ, velocity kt
 * (green inbound / red outbound), echo tops kft, MRMS Q2 inches. */
function RadarLegend({ radar }: { radar: RadarSource }) {
  const meta = radarProductMeta(radar);
  const name =
    radar.kind === 'national' ? meta.label : `${radar.site} ${radar.product} · ${meta.sub}`;
  const stops = meta.legend;
  const mid = stops[Math.floor(stops.length / 2)];
  const diverging = meta.unit === 'kt';
  return (
    <>
      <SectionLabel>
        {name} ({meta.unit})
      </SectionLabel>
      <div className="flex h-2.5 overflow-hidden rounded-full" aria-hidden>
        {stops.map((s) => (
          <span key={s.label} className="h-full flex-1" style={{ backgroundColor: s.color }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-ink-3">
        <span>
          {stops[0].label}
          {diverging ? ' in' : ''}
        </span>
        <span>{mid.label}</span>
        <span>
          {stops[stops.length - 1].label}
          {diverging ? ' out' : ''} {meta.unit}
        </span>
      </div>
    </>
  );
}

/** Model preview legend: dBZ ramp for simulated reflectivity (same ramp as
 * observed reflectivity); the proxied ncWMS GetLegendGraphic image for other
 * fields, falling back to labeled range chips if the proxy is unavailable. */
function ModelLegend({ model }: { model: ModelSelection }) {
  const [imgFailed, setImgFailed] = useState(false);
  const field = FIELDS[model.field];
  const name = `${MODELS[model.model].label} · ${field.label}`;

  if (field.reflectivity) {
    const stops = NATIONAL_PRODUCT_META.n0q.legend; // dBZ ramp
    return (
      <>
        <SectionLabel>{name} (dBZ)</SectionLabel>
        <div className="flex h-2.5 overflow-hidden rounded-full" aria-hidden>
          {stops.map((s) => (
            <span key={s.label} className="h-full flex-1" style={{ backgroundColor: s.color }} />
          ))}
        </div>
        <div className="mt-1 flex justify-between font-mono text-[10px] text-ink-3">
          <span>{stops[0].label}</span>
          <span>{stops[Math.floor(stops.length / 2)].label}</span>
          <span>{stops[stops.length - 1].label} dBZ</span>
        </div>
      </>
    );
  }

  const range = fieldRange(model.model, model.field);
  // MSLP is served in Pa — display hPa.
  const hpa = model.field === 'mslp';
  const fmt = (v: number) => (hpa ? String(Math.round(v / 100)) : String(v));
  return (
    <>
      <SectionLabel>
        {name} ({hpa ? 'hPa' : field.unit})
      </SectionLabel>
      {!imgFailed ? (
        <img
          key={modelLegendUrl(model)}
          src={modelLegendUrl(model)}
          alt={`${name} color scale`}
          onError={() => setImgFailed(true)}
          className="h-28 w-auto rounded-chip border border-line object-contain"
        />
      ) : (
        <div className="flex gap-1.5">
          <span className="rounded-chip border border-line px-2 py-1 font-mono text-[11px] text-ink-2">
            {fmt(range[0])} {hpa ? 'hPa' : field.unit} low
          </span>
          <span className="rounded-chip border border-line px-2 py-1 font-mono text-[11px] text-ink-2">
            {fmt(range[1])} {hpa ? 'hPa' : field.unit} high
          </span>
        </div>
      )}
    </>
  );
}

export function LegendContent({
  radar,
  model,
  mode = 'radar',
  obs,
  layers,
  day = 1,
  radarVisible = true,
}: {
  radar?: RadarSource;
  model?: ModelSelection | null;
  /** Active mode — the radar/model ramps only show in their own mode; OBS
   * shows its product's ramp. */
  mode?: LiveMode;
  obs?: ObsProduct;
  /** Effective per-mode overlay enables (v11 Wave 2C): the legend renders
   * ONLY entries for layers actually visible. Omit → legacy "show all". */
  layers?: OverlayState;
  /** Active outlook day (the categorical section title follows it). */
  day?: 1 | 2 | 3;
  /** Radar raster on/off (RADAR mode) — hides the dBZ ramp when off. */
  radarVisible?: boolean;
}) {
  const showCat = layers == null || layers.cat || layers.torn || layers.hail || layers.wind;
  const showWarnings = layers == null || layers.warnings;
  const showWatches = layers == null || layers.watches;
  const showMcd = layers == null || layers.mcd;
  const showSps = layers == null || layers.sps;
  const showPs = layers == null || layers.probsevere;
  const warningRows = WARNING_ROWS.filter((r) =>
    r.name.endsWith('Watch')
      ? showWatches
      : r.name === 'Mesoscale discussion'
        ? showMcd
        : r.name === 'Special weather statement'
          ? showSps
          : showWarnings,
  );
  return (
    <div>
      {showCat && (
        <>
          <SectionLabel>Day {day} outlook</SectionLabel>
          <ul className="space-y-1">
            {OUTLOOK_ROWS.map((r) => (
              <li key={r.key} className="flex items-center gap-2">
                <span
                  className="h-3 w-5 shrink-0 rounded-[3px] border"
                  style={{ backgroundColor: `${SPC_CAT_COLORS[r.key]}59`, borderColor: SPC_CAT_COLORS[r.key] }}
                  aria-hidden
                />
                <span className="text-[12px] font-medium text-ink-1">{r.name}</span>
                <span className="ml-auto text-right text-[11px] leading-tight text-ink-3">{r.line}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {warningRows.length > 0 && (
        <>
          <SectionLabel>Warnings & watches</SectionLabel>
          <ul className="space-y-1">
            {warningRows.map((r) => (
              <li key={r.name} className="flex items-center gap-2">
                <span
                  className="h-3 w-5 shrink-0 rounded-[3px] border"
                  style={{ backgroundColor: `${r.color}2E`, borderColor: r.color }}
                  aria-hidden
                />
                <span className="text-[12px] text-ink-1">{r.name}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {showPs && (
        <>
          <SectionLabel>ProbSevere probability</SectionLabel>
          <div className="flex h-2.5 overflow-hidden rounded-full" aria-hidden>
            <span className="h-full flex-1" style={{ backgroundColor: '#F6E27A' }} />
            <span className="h-full flex-1" style={{ backgroundColor: '#F2A93B' }} />
            <span className="h-full flex-1" style={{ backgroundColor: '#E5484D' }} />
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-ink-3">
            <span>10%</span>
            <span>50</span>
            <span>100%</span>
          </div>
        </>
      )}

      {mode === 'radar' && radar && radarVisible && <RadarLegend radar={radar} />}
      {mode === 'obs' && obs && <RadarLegend radar={{ kind: 'national', product: obs }} />}
      {mode === 'models' && model && <ModelLegend model={model} />}
      {mode === 'nadocast' && (
        <>
          <SectionLabel>Nadocast tornado probability</SectionLabel>
          <div className="flex h-2.5 overflow-hidden rounded-full" aria-hidden>
            {NADOCAST_PROB_STEPS.map((s) => (
              <span key={s.pct} className="h-full flex-1" style={{ backgroundColor: s.color }} />
            ))}
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-ink-3">
            <span>{NADOCAST_PROB_STEPS[0].pct}%</span>
            <span>{NADOCAST_PROB_STEPS[Math.floor(NADOCAST_PROB_STEPS.length / 2)].pct}</span>
            <span>{NADOCAST_PROB_STEPS[NADOCAST_PROB_STEPS.length - 1].pct}%</span>
          </div>
        </>
      )}
    </div>
  );
}

export default function Legend({
  className,
  radar,
  model,
  mode,
  obs,
  layers,
  day,
  radarVisible,
}: {
  className?: string;
  radar?: RadarSource;
  model?: ModelSelection | null;
  mode?: LiveMode;
  obs?: ObsProduct;
  layers?: OverlayState;
  day?: 1 | 2 | 3;
  radarVisible?: boolean;
}) {
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LEGEND_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(LEGEND_KEY, o ? '0' : '1');
      } catch {
        /* storage blocked */
      }
      return !o;
    });
  };

  return (
    <div
      className={cn(
        'w-[240px] rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] shadow-drawer backdrop-blur-[8px]',
        className,
      )}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between px-3 py-2.5"
      >
        <span className="label-caps text-ink-2">Legend</span>
        <ChevronDown
          className={cn('size-4 text-ink-3 transition-transform duration-200', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && (
        <div className="max-h-[46vh] overflow-y-auto border-t border-line px-3 pt-1 pb-3">
          <LegendContent radar={radar} model={model} mode={mode} obs={obs} layers={layers} day={day} radarVisible={radarVisible} />
        </div>
      )}
    </div>
  );
}
