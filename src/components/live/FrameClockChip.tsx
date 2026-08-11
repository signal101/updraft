// FrameClockChip — floating map overlay showing the ACTIVE transport frame's
// valid time: big in the user's local timezone ("Sun Aug 10 · 10:50 AM EDT")
// with the UTC time ("15:50 UTC") in small mono beneath (design.md §9:
// timestamps shown local + UTC). An amber LIVE dot+label appears only while
// playing parked on the newest frame — the live edge. Driven purely by
// props; Live.tsx feeds it the active transport frame's date (no fetching).
// Rendered hidden below sm (the transport bar shows the frame time there).

import { formatUtcTime } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface FrameClockChipProps {
  /** Valid time of the active transport frame. */
  date: Date;
  /** Playing AND the active frame is the newest — the live edge. */
  live: boolean;
  className?: string;
}

/** "Sun Aug 10" in the user's locale/tz. */
const DAY_FMT = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
/** "10:50 AM EDT" in the user's locale/tz. */
const TIME_FMT = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

export default function FrameClockChip({ date, live, className }: FrameClockChipProps) {
  return (
    <div
      role="status"
      aria-label={`Frame valid time ${formatUtcTime(date)}`}
      className={cn(
        'pointer-events-none flex-col rounded-panel border border-line',
        'bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-3 py-1.5 shadow-drawer backdrop-blur-[8px]',
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-[15px] leading-tight font-medium whitespace-nowrap text-ink-1">
          {DAY_FMT.format(date)} · {TIME_FMT.format(date)}
        </span>
        {live && (
          <span className="flex shrink-0 items-center gap-1" aria-hidden>
            <span className="size-1.5 animate-pulse rounded-full bg-amber" />
            <span className="font-mono text-[9px] tracking-widest text-amber">LIVE</span>
          </span>
        )}
      </div>
      <span className="font-mono text-[10.5px] leading-tight text-ink-3 tabular-nums">
        {formatUtcTime(date)}
      </span>
    </div>
  );
}
