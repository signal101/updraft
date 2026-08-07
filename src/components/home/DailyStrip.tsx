import { useMemo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Droplet } from 'lucide-react';
import DataPanel from '@/components/DataPanel';
import ConditionGlyph from '@/components/home/ConditionGlyph';
import { pairDailyPeriods, dayLabel, conditionKind } from '@/lib/nws';
import type { NwsDailyDay, NwsPointForecast } from '@/lib/nws';
import { CADENCE } from '@/lib/freshness';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

// "Next 7 days" (home spec C4) — seven equal day cards. ≥md: a 7-column grid
// filling the panel; <md: horizontal scroll-snap. Card hierarchy: day label,
// condition glyph (20px), HIGH temp large/semibold, LOW temp muted/smaller
// below it, precip chance with a droplet (space reserved when 0 so cards
// stay equal height).

function DayCard({ d, i, reduced }: { d: NwsDailyDay; i: number; reduced: boolean }) {
  // First card is always the amber "current" card (TODAY, or TONIGHT when
  // the feed starts with the night period) — the label itself comes from
  // dayLabel, which never slices the NWS period name (v10.6 "THI" fix).
  const isCurrent = i === 0;
  const pop = d.precipPct != null && d.precipPct > 0 ? Math.round(d.precipPct) : null;

  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
      whileInView={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.3, delay: i * 0.04, ease: EASE }}
      style={{ scrollSnapAlign: 'start' }}
      className={cn(
        'flex w-[96px] shrink-0 cursor-default flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-center transition-colors duration-150',
        'sm:w-[110px] md:w-auto md:min-w-0',
        isCurrent ? 'border-amber bg-amber-dim' : 'border-line bg-ground-2 hover:bg-ground-3',
      )}
    >
      {/* Day label — first card reads TODAY/TONIGHT in amber, others weekday abbrevs. */}
      <span
        className={cn(
          'font-mono text-[11px] tracking-[0.08em]',
          isCurrent ? 'font-semibold text-amber' : 'text-ink-3',
        )}
      >
        {dayLabel(d, i)}
      </span>

      {d.day ? (
        <ConditionGlyph kind={conditionKind(d.day)} className="size-5 text-ink-2" />
      ) : (
        <ConditionGlyph kind="moon" className="size-5 text-ink-2" />
      )}

      {/* High — primary read */}
      <span className="text-[20px] leading-none font-semibold text-ink-1 tabular-nums">
        {d.hi != null ? `${Math.round(d.hi)}°` : '—'}
      </span>

      {/* Low — secondary, muted, below the high */}
      <span className="text-[13px] leading-none text-ink-3 tabular-nums">
        {d.lo != null ? `${Math.round(d.lo)}°` : '—'}
      </span>

      {/* Precip chance — droplet + %, only when >0; height reserved otherwise. */}
      <span className="flex h-4 items-center gap-1">
        {pop != null && (
          <>
            <Droplet className="size-3" aria-hidden />
            <span
              className={cn('font-mono text-[11px] tabular-nums', pop >= 30 ? 'text-wind' : 'text-ink-3')}
            >
              {pop}%
            </span>
          </>
        )}
      </span>
    </motion.div>
  );
}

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
          <div
            className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 md:mx-0 md:grid md:grid-cols-7 md:overflow-visible md:px-0 md:pb-0"
            style={{ scrollSnapType: 'x proximity' }}
          >
            {days.map((d, i) => (
              <DayCard key={`${d.name}-${i}`} d={d} i={i} reduced={!!reduced} />
            ))}
          </div>
          {/* right-edge scroll affordance — mobile scroll only (grid fits ≥md) */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-10 md:hidden"
            style={{ background: 'linear-gradient(to right, transparent, var(--bg-1))' }}
          />
        </div>
      )}
    </DataPanel>
  );
}
