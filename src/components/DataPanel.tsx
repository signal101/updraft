import type { ReactNode } from 'react';
import FreshnessChip from '@/components/FreshnessChip';
import { cn } from '@/lib/utils';

// DataPanel (design.md §7.5): --bg-1, 1px --line, radius 10, padding 24/16.
// Header row: uppercase Label left, FreshnessChip right; optional Explain link.

export interface DataPanelProps {
  /** Uppercase section label, e.g. "TODAY'S SEVERE THREAT". */
  title: string;
  /** Freshness chip config — required by the doctrine (every panel header). */
  freshness?: {
    source: string;
    lastOk: string | number | Date | null | undefined;
    cadenceSec: number;
    stale?: boolean;
    affects?: string;
  };
  /** Small right-aligned note after the chip (Data S, --text-3). */
  headerNote?: string;
  /** Optional "Explain" link rendered under the header. */
  onExplain?: () => void;
  explainLabel?: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

export default function DataPanel({
  title,
  freshness,
  headerNote,
  onExplain,
  explainLabel = 'Explain',
  children,
  className,
  contentClassName,
}: DataPanelProps) {
  return (
    <section className={cn('rounded-panel border border-line bg-ground-1 p-4 md:p-6', className)}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="label-caps text-ink-3">{title}</h2>
        <div className="ml-auto flex items-center gap-2">
          {headerNote && <span className="font-mono text-[12px] text-ink-3">{headerNote}</span>}
          {freshness && <FreshnessChip {...freshness} />}
        </div>
      </header>
      {onExplain && (
        <button
          type="button"
          onClick={onExplain}
          className="mt-1.5 inline-flex cursor-pointer items-center gap-1 text-[13px] text-ink-3 transition-colors duration-150 hover:text-amber"
        >
          {explainLabel} <span aria-hidden>→</span>
        </button>
      )}
      <div className={cn('mt-4', contentClassName)}>{children}</div>
    </section>
  );
}
