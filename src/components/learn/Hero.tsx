import { memo, useCallback, useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import WordReveal, { EASE } from '@/components/learn/WordReveal';
import { chapterHref } from '@/components/learn/data';

// learn.md §1 — Hero: full-width band (to the content column edges), 60vh
// desktop / 52vh mobile, ch05-supercell.jpg under a 62% #0A101D overlay with a
// bottom readability feather into --bg-0. Background slow-scales 1→1.06 on
// scroll-through; the scroll cue is the only looping animation on the page.

const HEADLINE = 'Understand the storm. Then read the sky.';
// CTA row rises 300ms after the headline's last word lands (8 words, 0.09 stagger).
const CTA_DELAY = 0.3 + (HEADLINE.split(' ').length - 1) * 0.09 + 0.5;

const ScrollCue = memo(function ScrollCue() {
  const reduced = useReducedMotion();
  if (reduced) return null;
  return (
    <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2" aria-hidden>
      <div className="relative h-11 w-px overflow-visible bg-line-strong">
        <motion.span
          className="absolute left-1/2 top-0 size-1 -translate-x-1/2 rounded-full bg-amber"
          animate={{ y: [0, 40], opacity: [0, 1, 1, 0] }}
          transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut', times: [0, 0.15, 0.8, 1] }}
        />
      </div>
    </div>
  );
});

export default function Hero() {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const bgScale = useTransform(scrollYProgress, [0, 1], [1, 1.06]);

  const scrollToTracks = useCallback(() => {
    const el = document.getElementById('tracks');
    el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, [reduced]);

  return (
    <section
      ref={ref}
      aria-label="The Updraft textbook"
      // Mobile: min-h (not fixed h) so the band grows when the headline +
      // sub + CTA stack is taller than 52vh — a fixed 52vh box clipped the
      // H1's top at 390px (v10.6). Desktop keeps the fixed 60vh band.
      className="relative -mx-4 flex min-h-[52vh] flex-col justify-end overflow-hidden md:-mx-6 md:h-[60vh] md:min-h-[380px]"
    >
      {/* Background: image + readability overlay + bottom feather into --bg-0 */}
      <motion.div className="absolute inset-0 will-change-transform" style={reduced ? undefined : { scale: bgScale }}>
        <img
          src="/img/ch05-supercell.jpg"
          alt=""
          className="h-full w-full object-cover"
          loading="eager"
          decoding="async"
        />
      </motion.div>
      <div className="absolute inset-0" style={{ backgroundColor: 'rgba(10,16,29,0.62)' }} aria-hidden />
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(to top, var(--bg-0) 0%, transparent 34%)' }}
        aria-hidden
      />

      {/* Content, bottom-left aligned */}
      <div className="relative mx-auto w-full max-w-[1200px] px-4 pb-16 md:px-6 md:pb-20">
        <motion.p
          className="label-caps text-amber"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease: EASE }}
        >
          The Updraft Textbook
        </motion.p>
        <h1 className="mt-3 max-w-[16ch] font-serif text-[40px] leading-[1.05] font-semibold tracking-[-0.02em] text-ink-1 md:text-[56px]">
          <WordReveal text={HEADLINE} mode="load" />
        </h1>
        <motion.p
          className="mt-4 max-w-[56ch] text-[15px] leading-[1.55] text-ink-2 md:text-[16px]"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: CTA_DELAY - 0.15, ease: EASE }}
        >
          Fifteen free chapters on how tornadoes form, how forecasters see them coming, and how to stay
          safe — the same science that powers every map and number on this site.
        </motion.p>
        <motion.div
          className="mt-6 flex flex-wrap items-center gap-3"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: CTA_DELAY, ease: EASE }}
        >
          <a
            href={chapterHref(1)}
            className="inline-flex h-11 cursor-pointer items-center rounded-chip bg-amber px-5 text-[14px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
          >
            Start Chapter 1 <span aria-hidden className="ml-1.5">→</span>
          </a>
          <button
            type="button"
            onClick={scrollToTracks}
            className="inline-flex h-11 cursor-pointer items-center rounded-chip border border-line-strong px-5 text-[14px] font-medium text-ink-1 transition-colors duration-150 hover:border-ink-3 hover:text-ink-1"
          >
            How the book is organized
          </button>
        </motion.div>
        <motion.p
          className="mt-5 font-mono text-[12px] tracking-[0.02em] text-ink-3"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, delay: CTA_DELAY + 0.15 }}
        >
          15 CHAPTERS · 2 TRACKS · FREE · NO ACCOUNT
        </motion.p>
      </div>

      <ScrollCue />
    </section>
  );
}
