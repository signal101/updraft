// Legend (live.md §4) — collapsible card, bottom-left above attribution on
// desktop; embedded as a tab inside the mobile layer sheet. Open state
// persists to localStorage.

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SPC_CAT_COLORS, THREAT } from '@/lib/map-utils';
import { radarProductMeta } from '@/lib/radar';
import type { RadarSource } from '@/lib/radar';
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
  { name: 'Tornado / Severe Watch', color: THREAT.wind },
  { name: 'Mesoscale discussion', color: THREAT.accent },
];

function SectionLabel({ children }: { children: string }) {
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

export function LegendContent({ radar }: { radar?: RadarSource }) {
  return (
    <div>
      <SectionLabel>Day 1 outlook</SectionLabel>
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

      <SectionLabel>Warnings & watches</SectionLabel>
      <ul className="space-y-1">
        {WARNING_ROWS.map((r) => (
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

      {radar && <RadarLegend radar={radar} />}
    </div>
  );
}

export default function Legend({ className, radar }: { className?: string; radar?: RadarSource }) {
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
          <LegendContent radar={radar} />
        </div>
      )}
    </div>
  );
}
