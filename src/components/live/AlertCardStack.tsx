// AlertCardStack (v14 Wave 7) — the WeatherFront-style compact card that
// floats on the map when the user clicks a product. Contract from the user's
// reference screenshots:
//   - colored product title (per-event accent) on a dark card
//   - "Expires: Aug 6, 3:00 PM (28m)" with a live countdown
//   - the structured hazard rows (Wind: 60 MPH - Radar indicated)
//   - an ⓘ button that opens the FULL product text (ProductViewer)
//   - ‹ › + dot pagination when a warning stacks on a watch + MCD + outlook
//   - a small ? hover carries the one-line hint — the long generic explainers
//     were removed from default views at the user's direction.
// This component is PURE UI: mapping hits → cards lives in lib/alert-cards.

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, X } from 'lucide-react';

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { formatLocalShort, type AlertCardModel } from '@/lib/alert-cards';
import { cn } from '@/lib/utils';

export interface AlertCardStackProps {
  cards: AlertCardModel[];
  onClose: () => void;
  /** ⓘ pressed — the parent opens the ProductViewer for this card. */
  onOpenViewer: (card: AlertCardModel) => void;
  /** Card index change (parent highlights the geometry of the front card). */
  onFrontCardChange?: (card: AlertCardModel) => void;
  className?: string;
}

/** "(28m)" / "(1h 12m)" / "(2d 4h)" / "expired". */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return 'expired';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `(${min}m)`;
  const h = Math.floor(min / 60);
  if (h < 48) return `(${h}h ${min % 60}m)`;
  const d = Math.floor(h / 24);
  return `(${d}d ${h % 24}h)`;
}

/** Ticking clock for the countdown — 15 s granularity is plenty for "28m". */
function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export default function AlertCardStack({
  cards,
  onClose,
  onOpenViewer,
  onFrontCardChange,
  className,
}: AlertCardStackProps) {
  const [idx, setIdx] = useState(0);
  const now = useNow();

  // A new stack (new click) resets to the most decision-critical card.
  const stackKey = useMemo(() => cards.map((c) => c.id).join('|'), [cards]);
  useEffect(() => setIdx(0), [stackKey]);

  const card = cards[Math.min(idx, cards.length - 1)];
  useEffect(() => {
    if (card && onFrontCardChange) onFrontCardChange(card);
  }, [card, onFrontCardChange]);

  if (!card) return null;

  const expiry =
    card.expiresAtMs != null
      ? `Expires: ${formatLocalShort(card.expiresAtMs)} ${formatRemaining(card.expiresAtMs - now)}`
      : null;

  return (
    <div
      className={cn(
        'pointer-events-auto w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-panel border border-line bg-[color-mix(in_srgb,var(--bg-1)_96%,transparent)] shadow-drawer backdrop-blur-[8px]',
        className,
      )}
      role="dialog"
      aria-label={card.title}
    >
      {/* per-event accent bar */}
      <div className="h-[3px] w-full" style={{ backgroundColor: card.color }} aria-hidden />

      <div className="px-3.5 pt-2.5 pb-2">
        {/* header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[13.5px] leading-[1.3] font-semibold" style={{ color: card.color }}>
              {card.title}
            </p>
            {card.subtitle && (
              <p className="mt-0.5 truncate font-mono text-[10.5px] tracking-wide text-ink-3">{card.subtitle}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {card.hint && (
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="What is this product?"
                      className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-ground-2 hover:text-ink-1"
                    >
                      <span className="font-mono text-[11px]">?</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[260px] text-[12px]">
                    {card.hint}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-ground-2 hover:text-ink-1"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>

        {/* expiry countdown */}
        {expiry && <p className="mt-1.5 font-mono text-[11px] text-ink-2 tabular-nums">{expiry}</p>}

        {/* hazard rows */}
        {card.fields.length > 0 && (
          <div className="mt-2 space-y-1 border-t border-line pt-2">
            {card.fields.map((f, i) => (
              <p key={`${f.label}-${i}`} className="font-mono text-[12px] leading-[1.45]">
                <span className="text-ink-3">{f.label}: </span>
                <span className="text-ink-1">{f.value}</span>
              </p>
            ))}
          </div>
        )}

        {/* footer: pagination + full-text button */}
        <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2">
          <div className="flex items-center gap-1.5">
            {cards.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous product"
                  onClick={() => setIdx((i) => (i - 1 + cards.length) % cards.length)}
                  className="flex size-6 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-ground-2 hover:text-ink-1"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <div className="flex items-center gap-1" aria-label={`Product ${idx + 1} of ${cards.length}`}>
                  {cards.map((c, i) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-label={`Show ${c.title}`}
                      onClick={() => setIdx(i)}
                      className="p-0.5"
                    >
                      <span
                        className="block size-1.5 rounded-full transition-colors"
                        style={{ backgroundColor: i === idx ? c.color : 'var(--line)' }}
                      />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="Next product"
                  onClick={() => setIdx((i) => (i + 1) % cards.length)}
                  className="flex size-6 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-ground-2 hover:text-ink-1"
                >
                  <ChevronRight className="size-4" />
                </button>
              </>
            )}
          </div>
          {card.viewer && (
            <button
              type="button"
              onClick={() => onOpenViewer(card)}
              aria-label={`View full ${card.title} text`}
              className="flex items-center gap-1.5 rounded-chip border border-line bg-ground-2 px-2.5 py-1 font-mono text-[10.5px] tracking-wide text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
            >
              <Info className="size-3.5" />
              FULL TEXT
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
