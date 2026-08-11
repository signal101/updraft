// RadarColorbar — slim vertical dBZ gradient docked on the map's right edge
// (WeatherFront-style always-on ramp). The gradient stops come straight from
// NATIONAL_PRODUCT_META — the SAME source of truth as the Legend popover —
// so the two can never drift.

import { NATIONAL_PRODUCT_META } from '@/lib/radar';
import type { NationalProduct } from '@/lib/radar';

// The ramp spans the full reflectivity range; legend stop labels ("70+")
// are dBZ values pinned onto it. Ticks are evenly spaced across the span.
const DBZ_MIN = -20;
const DBZ_MAX = 80;
const TICKS = [80, 60, 40, 20, 0, -20] as const;

/** Stop label ("10", "70+") → percent up the bar (0 = DBZ_MIN at the bottom). */
function stopPct(label: string): number {
  const v = Number(label.replace('+', ''));
  if (!Number.isFinite(v)) return 0;
  return Math.min(100, Math.max(0, ((v - DBZ_MIN) / (DBZ_MAX - DBZ_MIN)) * 100));
}

export default function RadarColorbar({ product = 'n0q' }: { product?: NationalProduct }) {
  const meta = NATIONAL_PRODUCT_META[product];
  // `to top` = first stop sits at the BOTTOM (low dBZ), matching tick order.
  const gradient = `linear-gradient(to top, ${meta.legend.map((s) => `${s.color} ${stopPct(s.label)}%`).join(', ')})`;
  return (
    // Clears the bottom-right scale bar; desktop only (mobile stays clean).
    <div className="pointer-events-none absolute bottom-16 right-3 z-10 hidden sm:block" aria-hidden>
      <div className="flex flex-col items-center gap-1 rounded border border-white/10 bg-[#0A101D]/70 px-1.5 py-1.5 backdrop-blur-sm">
        <span className="font-mono text-[9px] leading-none text-zinc-300">{meta.unit}</span>
        {/* mr-6 reserves pill space for the absolute tick labels. */}
        <div className="relative mr-6 h-36 w-2 rounded-sm" style={{ background: gradient }}>
          {TICKS.map((t) => (
            <span
              key={t}
              className="absolute left-full ml-1 -translate-y-1/2 font-mono text-[9px] leading-none text-zinc-300"
              style={{ top: `${((DBZ_MAX - t) / (DBZ_MAX - DBZ_MIN)) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
