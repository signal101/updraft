import { motion, useReducedMotion } from 'framer-motion';
import WordReveal, { EASE } from '@/components/learn/WordReveal';
import { chapterHref } from '@/components/learn/data';

// learn.md §6 — Closing band: centered serif statement + amber CTA.

export default function ClosingBand() {
  const reduced = useReducedMotion();
  return (
    <section aria-label="Begin reading" className="border-t border-line py-24 text-center md:py-32">
      <h2 className="mx-auto max-w-[18ch] font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 md:text-[40px]">
        <WordReveal text="Free forever. No account. Just science." />
      </h2>
      <motion.p
        className="mx-auto mt-4 max-w-[52ch] text-[13px] leading-[1.5] text-ink-2 md:text-[14px]"
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.4, delay: 0.2, ease: EASE }}
      >
        Fifteen chapters. About four hours. A lifetime of reading the sky differently.
      </motion.p>
      <motion.div
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.4, delay: 0.35, ease: EASE }}
      >
        <a
          href={chapterHref(1)}
          className="mt-8 inline-flex h-11 cursor-pointer items-center rounded-chip bg-amber px-6 text-[14px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
        >
          Begin Chapter 1 <span aria-hidden className="ml-1.5">→</span>
        </a>
      </motion.div>
    </section>
  );
}
