import { Link } from 'react-router';
import { motion, useReducedMotion } from 'framer-motion';
import WordReveal, { EASE } from '@/components/learn/WordReveal';
import { chapterHref } from '@/components/learn/data';
import { cn } from '@/lib/utils';

// learn.md §4 — The Explain Loop: copy left, a deliberately non-interactive
// ExplainDrawer mock right (built from real UI elements, labeled as a preview).

const DEPTHS = ['Plain', 'Applied', 'Technical'] as const;

function DrawerMock() {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className="rounded-panel border border-line bg-ground-2 p-5"
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 40 }}
      whileInView={{ opacity: 1, x: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.4, ease: EASE }}
      aria-label="Preview of Explain Mode (non-interactive)"
    >
      {/* Context header */}
      <p className="label-caps text-tornado">Tornado Warning · NWS Norman</p>
      <p className="mt-1.5 font-mono text-[12px] text-ink-3">ISSUED 20:41Z · EXPIRES 21:15Z · NWS ALERTS</p>

      {/* Depth tabs — Plain active, one-time amber underline draw */}
      <div className="mt-4 flex gap-1 rounded-chip border border-line bg-ground-1 p-1" role="presentation">
        {DEPTHS.map((d) => (
          <span
            key={d}
            className={cn(
              'relative flex-1 rounded-[4px] px-2 py-1.5 text-center text-[12px] font-semibold tracking-[0.08em] uppercase',
              d === 'Plain' ? 'bg-amber-dim text-amber' : 'text-ink-3',
            )}
          >
            {d}
            {d === 'Plain' && (
              <motion.span
                className="absolute inset-x-2 bottom-0.5 h-0.5 origin-left rounded-full bg-amber"
                initial={reduced ? { opacity: 0 } : { scaleX: 0 }}
                whileInView={reduced ? { opacity: 1 } : { scaleX: 1 }}
                viewport={{ once: true, amount: 0.6 }}
                transition={{ duration: 0.5, delay: 0.35, ease: EASE }}
              />
            )}
          </span>
        ))}
      </div>

      {/* Sample plain-language body */}
      <p className="mt-4 font-serif text-[15px] leading-[1.6] text-ink-1">
        A tornado is happening now or is expected within minutes. This polygon is the specific area
        at risk — inside it, go to the lowest floor and an interior room immediately.
      </p>

      {/* From the textbook card */}
      <div className="mt-4 flex gap-3 rounded-chip border border-line bg-ground-1 p-3">
        <img
          src="/img/thumb-ch13.jpg"
          alt=""
          loading="lazy"
          decoding="async"
          className="h-16 w-28 shrink-0 rounded-[4px] border border-line object-cover"
        />
        <div className="min-w-0">
          <p className="label-caps text-ink-3">From the textbook</p>
          <p className="mt-1 truncate text-[13px] font-semibold text-ink-1">Ch 13 · Forecast to Warning</p>
          <p className="mt-0.5 line-clamp-2 text-[12px] leading-[1.4] text-ink-2">
            “A warning is the moment the forecast becomes a decision about lives.”
          </p>
        </div>
      </div>

      <p className="mt-4 font-mono text-[12px] text-ink-3">
        EXPLAIN MODE — AVAILABLE ON EVERY LIVE OBJECT · PREVIEW
      </p>
    </motion.div>
  );
}

export default function ExplainLoop() {
  return (
    <section
      aria-label="The explain loop"
      className="-mx-4 border-y border-line bg-ground-1 px-4 py-16 md:-mx-6 md:px-6 md:py-16"
    >
      <div className="mx-auto grid w-full max-w-[1200px] items-center gap-10 md:grid-cols-2 md:gap-12">
        <div>
          <h2 className="max-w-[18ch] font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
            <WordReveal text="Every number on the Live map opens a chapter." />
          </h2>
          <p className="mt-4 max-w-[56ch] text-[14px] leading-[1.55] text-ink-2 md:text-[15px]">
            Tap a warning polygon and Updraft shows you the physics behind it — plain language first,
            technical detail when you want it. The textbook isn't beside the tools. It's inside them.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              to="/live"
              className="inline-flex h-11 cursor-pointer items-center rounded-chip border border-line-strong px-5 text-[14px] font-medium text-ink-1 transition-colors duration-150 hover:border-ink-3"
            >
              Try the Live map <span aria-hidden className="ml-1.5">→</span>
            </Link>
            <a
              href={chapterHref(13)}
              className="inline-flex h-11 cursor-pointer items-center px-1 text-[14px] font-medium text-amber transition-colors duration-150 hover:text-amber-hover"
            >
              Read Chapter 13 <span aria-hidden className="ml-1.5">→</span>
            </a>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[420px] md:max-w-none">
          <DrawerMock />
        </div>
      </div>
    </section>
  );
}
