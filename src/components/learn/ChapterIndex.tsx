import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import WordReveal, { EASE } from '@/components/learn/WordReveal';
import { chapterHref, TRACK_I, TRACK_II } from '@/components/learn/data';
import type { Chapter } from '@/components/learn/data';
import { cn } from '@/lib/utils';

// learn.md §3 — Chapter Index: 3/2/1 grid of chapter cards with real
// thumbnails. Track I renders fully; Track II sits under a labeled divider and
// collapses behind a toggle on mobile only. Cards are real links.

function ChapterCard({ chapter, index }: { chapter: Chapter; index: number }) {
  const reduced = useReducedMotion();
  return (
    <motion.a
      href={chapterHref(chapter.n)}
      className="group block cursor-pointer overflow-hidden rounded-panel border border-line bg-ground-1 transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-line-strong"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.45, delay: (index % 3) * 0.06, ease: EASE }}
    >
      <div className="relative aspect-[16/9] overflow-hidden border-b border-line">
        <img
          src={`/img/thumb-ch${String(chapter.n).padStart(2, '0')}.jpg`}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-[400ms] group-hover:scale-[1.03]"
        />
      </div>
      <div className="p-4 md:p-5">
        <div className="flex items-baseline justify-between gap-2">
          <p className="label-caps text-amber">CH {String(chapter.n).padStart(2, '0')}</p>
          <p className="font-mono text-[12px] text-ink-3">TRACK {chapter.track === 1 ? 'I' : 'II'}</p>
        </div>
        <h3
          className={cn(
            'mt-2 inline font-serif text-[18px] leading-[1.3] font-semibold tracking-[-0.005em] text-ink-1 md:text-[20px]',
            // amber underline draw on hover (200ms)
            'bg-gradient-to-r from-amber to-amber bg-[length:0%_2px] bg-left-bottom bg-no-repeat pb-0.5',
            'transition-[background-size] duration-200 group-hover:bg-[length:100%_2px]',
          )}
        >
          {chapter.title}
        </h3>
        <p className="mt-2 line-clamp-2 text-[13px] leading-[1.5] text-ink-2">{chapter.blurb}</p>
        <p className="mt-3 font-mono text-[12px] text-ink-3">{chapter.minutes} min read</p>
      </div>
    </motion.a>
  );
}

function TrackDivider() {
  const reduced = useReducedMotion();
  return (
    <div className="mt-12 flex items-center gap-4" aria-hidden>
      <motion.span
        className="h-px flex-1 origin-left bg-line-strong"
        initial={reduced ? { opacity: 0 } : { scaleX: 0 }}
        whileInView={reduced ? { opacity: 1 } : { scaleX: 1 }}
        viewport={{ once: true, amount: 0.6 }}
        transition={{ duration: 0.4, ease: EASE }}
      />
      <span className="label-caps text-ink-3">Track II — The Tornado</span>
      <motion.span
        className="h-px flex-1 origin-right bg-line-strong"
        initial={reduced ? { opacity: 0 } : { scaleX: 0 }}
        whileInView={reduced ? { opacity: 1 } : { scaleX: 1 }}
        viewport={{ once: true, amount: 0.6 }}
        transition={{ duration: 0.4, ease: EASE }}
      />
    </div>
  );
}

export default function ChapterIndex() {
  const [showTrackII, setShowTrackII] = useState(false);

  return (
    <section id="chapters" aria-label="All fifteen chapters" className="scroll-mt-16 pb-16 md:pb-24">
      <h2 className="font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 md:text-[40px]">
        <WordReveal text="All fifteen chapters" />
      </h2>
      <p className="mt-3 max-w-[60ch] text-[13px] leading-[1.5] text-ink-2 md:text-[14px]">
        Every chapter links back to live data — and every live map on Updraft links back here.
      </p>

      {/* Track I — always fully visible */}
      <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {TRACK_I.map((c, i) => (
          <ChapterCard key={c.n} chapter={c} index={i} />
        ))}
      </div>

      <TrackDivider />

      {/* Track II — collapsed behind a toggle on mobile, always shown ≥768px */}
      <div
        className={cn(
          'mt-8 gap-6 sm:grid-cols-2 lg:grid-cols-3 md:grid',
          showTrackII ? 'grid' : 'hidden',
        )}
      >
        {TRACK_II.map((c, i) => (
          <ChapterCard key={c.n} chapter={c} index={i} />
        ))}
      </div>
      {!showTrackII && (
        <button
          type="button"
          onClick={() => setShowTrackII(true)}
          className="mt-6 inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-chip border border-line text-[14px] font-medium text-ink-2 transition-colors duration-150 hover:border-line-strong hover:text-ink-1 md:hidden"
          aria-expanded="false"
        >
          Show chapters 9–15 <span aria-hidden className="ml-1.5">↓</span>
        </button>
      )}
    </section>
  );
}
