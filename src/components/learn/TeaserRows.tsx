import { motion, useReducedMotion } from 'framer-motion';
import { EASE } from '@/components/learn/WordReveal';
import { chapterHref, CASE_STUDIES, TORNADO_TYPES } from '@/components/learn/data';
import type { TeaserCard } from '@/components/learn/data';
import { cn } from '@/lib/utils';

// learn.md §5 — teaser strips: historic outbreaks (2:3, 220px) + tornado
// morphology (square, 160px). Native horizontal scroll with edge fades; cards
// are real links into the static textbook.

function TeaserStrip({
  label,
  cards,
  footerHref,
  footerLabel,
  shape,
}: {
  label: string;
  cards: TeaserCard[];
  footerHref: string;
  footerLabel: string;
  shape: 'portrait' | 'square';
}) {
  const reduced = useReducedMotion();
  return (
    <div className="mt-10 first:mt-0">
      <p className="label-caps text-ink-3">{label}</p>
      <motion.div
        className="relative mt-4"
        initial={reduced ? { opacity: 0 } : { opacity: 0, x: 48 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.3, ease: EASE }}
      >
        <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
          {cards.map((card, i) => (
            <motion.a
              key={card.img}
              href={chapterHref(card.chapter)}
              className={cn(
                'group relative shrink-0 cursor-pointer snap-start overflow-hidden rounded-panel border border-line',
                shape === 'portrait' ? 'aspect-[2/3] w-[220px]' : 'aspect-square w-[160px]',
              )}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.35, delay: 0.05 * i, ease: EASE }}
            >
              <img
                src={card.img}
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-[400ms] group-hover:scale-[1.04]"
              />
              <div
                className="absolute inset-0"
                style={{ background: 'linear-gradient(to top, rgba(10,16,29,0.82) 0%, transparent 45%)' }}
                aria-hidden
              />
              <span className="absolute inset-x-3 bottom-3 font-mono text-[12px] tracking-[0.02em] text-ink-2 transition-colors duration-150 group-hover:text-ink-1">
                {card.caption}
              </span>
            </motion.a>
          ))}
        </div>
        {/* Edge fades — solid --bg-0 masks, functional scroll affordance */}
        <div
          className="pointer-events-none absolute inset-y-0 left-0 hidden w-8 md:block"
          style={{ background: 'linear-gradient(to right, var(--bg-0), transparent)' }}
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-y-0 right-0 w-8"
          style={{ background: 'linear-gradient(to left, var(--bg-0), transparent)' }}
          aria-hidden
        />
      </motion.div>
      <a
        href={footerHref}
        className="mt-4 inline-flex cursor-pointer items-center text-[13px] font-medium text-amber transition-colors duration-150 hover:text-amber-hover"
      >
        {footerLabel} <span aria-hidden className="ml-1.5">→</span>
      </a>
    </div>
  );
}

export default function TeaserRows() {
  return (
    <section aria-label="Case studies and tornado types" className="py-16 md:py-24">
      <TeaserStrip
        label="Historic outbreaks"
        cards={CASE_STUDIES}
        footerHref={chapterHref(15)}
        footerLabel="All in Chapter 15"
        shape="portrait"
      />
      <TeaserStrip
        label="Tornado morphology"
        cards={TORNADO_TYPES}
        footerHref={chapterHref(10)}
        footerLabel="Chapter 10 — Every Kind of Tornado"
        shape="square"
      />
    </section>
  );
}
