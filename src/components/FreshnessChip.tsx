import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { computeFreshness, cadenceLabel } from '@/lib/freshness';
import type { FreshnessState } from '@/lib/freshness';
import { relativeTime, relativeTimeLong, formatUtcTime } from '@/lib/format';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/utils';

// FreshnessChip (design.md §7.2): pill, 24px, radius 999, Data S mono.
// [status dot][SOURCE_LABEL · relative time] — quiet when fresh, loud when stale.

export interface FreshnessChipProps {
  /** Short source label, e.g. "SPC", "NWS". */
  source: string;
  /** ISO time of last successful fetch/issuance; null → unknown state. */
  lastOk: string | number | Date | null | undefined;
  /** Expected upstream cadence in seconds. */
  cadenceSec: number;
  /** Server stale flag wins over age math. */
  stale?: boolean;
  /** What staleness affects — shown in tooltip. */
  affects?: string;
  className?: string;
}

const DOT: Record<FreshnessState, string> = {
  fresh: 'bg-ok',
  aging: 'bg-aging',
  stale: 'bg-down',
  unknown: 'bg-unknown',
};

const CHIP: Record<FreshnessState, string> = {
  fresh: 'bg-ground-2 text-ink-3',
  aging: 'bg-amber-dim text-amber',
  stale: 'bg-[var(--stale-bg)] text-[var(--stale-text)]',
  unknown: 'bg-ground-2 text-ink-3',
};

export default function FreshnessChip({ source, lastOk, cadenceSec, stale, affects, className }: FreshnessChipProps) {
  const now = useNow(30_000);
  const state = computeFreshness({ lastOk, cadenceSec, stale }, now);

  const timePart = !lastOk
    ? 'no data'
    : state === 'stale'
      ? `last ok ${relativeTime(lastOk, now)}`
      : relativeTime(lastOk, now);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'inline-flex h-6 cursor-default items-center gap-1.5 rounded-full px-2.5 font-mono text-[12px] leading-none whitespace-nowrap',
            CHIP[state],
            className,
          )}
        >
          <span className={cn('size-1.5 shrink-0 rounded-full', DOT[state])} aria-hidden />
          <span className="uppercase">{source}</span>
          <span aria-hidden>·</span>
          <span>{timePart}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[260px] text-xs">
        <p className="font-medium">
          {source} — updates {cadenceLabel(cadenceSec)}
          {lastOk ? `; last ${relativeTimeLong(lastOk, now)} (${formatUtcTime(lastOk)})` : '; no data received yet'}.
        </p>
        {state === 'aging' && (
          <p className="mt-1 text-ink-2">Running behind its expected cadence — treat values as slightly dated.</p>
        )}
        {state === 'stale' && (
          <p className="mt-1 text-ink-2">This feed is overdue or failing{affects ? ` — ${affects}` : ''}. See Status for details.</p>
        )}
        {affects && state !== 'stale' && <p className="mt-1 text-ink-2">If stale: {affects}.</p>}
      </TooltipContent>
    </Tooltip>
  );
}
