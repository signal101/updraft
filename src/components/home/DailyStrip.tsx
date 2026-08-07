import { useMemo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import DataPanel from '@/components/DataPanel';
import ConditionGlyph from '@/components/home/ConditionGlyph';
import { pairDailyPeriods, dayAbbrev, conditionKind } from '@/lib/nws';
import type { NwsPointForecast } from '@/lib/nws';
import { CADENCE } from '@/lib/freshness';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

// "Next 7 days" (home spec C4) — one column per paired day/night period from
// the already-fetched NWS daily forecast. Mirrors the Next-12-Hours column
// language: abbrev, glyph, hi/lo, precip.

export default function DailyStrip({ forecast }: { forecast: NwsPointForecast | null }) {
  const reduced = useReducedMotion();
  const days = useMemo(() => pairDailyPeriods(forecast?.forecast?.periods ?? []).slice(0, 7), [forecast]);

  return (
    <DataPanel
      title="Next 7 days"
      freshness={{
        source: 'NWS',
        lastOk: forecast?.forecast?.updated ?? forecast?.forecastFetchedAt ?? null,
        cadenceSec: CADENCE.nwsForecast,
        affects: '7-day outlook',
      }}
      className="min-w-0"
      contentClassName="mt-2"
    >
      {days.length === 0 ? (
        <p className="text-[14px] text-ink-3">Daily forecast loading…</p>
      ) : (
        <div className="relative">
          <div className="no-scrollbar -mx-1 overflow-x-auto px-1 pb-1" style={{ scrollSnapType: 'x proximity' }}>
            <div className="flex">
              {days.map((d, i) => (
                <motion.div
                  key={`${d.name}-${i}`}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, x: 16 }}
                  whileInView={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ duration: 0.3, delay: i * 0.04, ease: EASE }}
                  className="flex w-20 shrink-0 cursor-default flex-col items-center gap-1 rounded-chip py-2 transition-colors duration-150 hover:bg-ground-2"
                  style={{ scrollSnapAlign: 'start' }}
                >
                  <span className="font-mono text-[12px] text-ink-3">
                    {/* First column reads "TODAY" (not "TOD"); other days keep 3-letter abbrevs. */}
                    {/^today$/i.test(d.name.trim()) ? 'TODAY' : dayAbbrev(d.name)}
                  </span>
                  {d.day ? (
                    <ConditionGlyph kind={conditionKind(d.day)} className="text-ink-2" />
                  ) : (
                    <ConditionGlyph kind="moon" className="text-ink-2" />
                  )}
                  <span className="font-mono text-[14px] text-ink-1">
                    {d.hi != null ? `${Math.round(d.hi)}°` : '—'}
                    <span className="text-ink-3">{d.lo != null ? ` / ${Math.round(d.lo)}°` : ''}</span>
                  </span>
                  <span
                    className={cn(
                      'font-mono text-[12px]',
                      d.precipPct != null && d.precipPct >= 30 ? 'text-wind' : 'text-ink-3',
                    )}
                  >
                    {d.precipPct != null && d.precipPct > 0 ? `${Math.round(d.precipPct)}%` : '—'}
                  </span>
                </motion.div>
              ))}
            </div>
          </div>
          {/* right-edge scroll affordance (matches the hourly strip) */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-10"
            style={{ background: 'linear-gradient(to right, transparent, var(--bg-1))' }}
          />
        </div>
      )}
    </DataPanel>
  );
}
