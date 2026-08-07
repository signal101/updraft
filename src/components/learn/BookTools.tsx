import { motion, useReducedMotion } from 'framer-motion';
import { EASE } from '@/components/learn/WordReveal';

// Link-out cards to the textbook's own companion pages (static, full page
// loads — they live under /learn/ like the chapters).

const TOOLS = [
  {
    href: '/learn/tools.html',
    name: 'Tools',
    blurb: 'Reference tables, cheat sheets, and the unit converter — the book’s working appendix.',
  },
  {
    href: '/learn/glossary.html',
    name: 'Glossary',
    blurb: 'Every term the book uses — 79 entries, cross-linked back into the chapters.',
  },
  {
    href: '/learn/progress.html',
    name: 'Progress',
    blurb: 'Your chapter visits and quiz scores, saved only in this browser.',
  },
  {
    href: '/learn/search.html',
    name: 'Search',
    blurb: 'Search all fifteen chapters and the glossary — or press Ctrl/⌘+K inside the book.',
  },
];

export default function BookTools() {
  const reduced = useReducedMotion();
  return (
    <section aria-label="Book tools" className="pb-16 md:pb-24">
      <p className="label-caps text-ink-3">Beyond the chapters</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {TOOLS.map((t, i) => (
          <motion.a
            key={t.href}
            href={t.href}
            className="group block cursor-pointer rounded-panel border border-line bg-ground-1 p-5 transition-[border-color,transform,background-color] duration-150 hover:-translate-y-0.5 hover:border-line-strong hover:bg-ground-2"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, delay: i * 0.06, ease: EASE }}
          >
            <p className="text-[15px] font-semibold text-ink-1">
              {t.name}
              <span aria-hidden className="ml-1.5 text-ink-3 transition-colors duration-150 group-hover:text-amber">→</span>
            </p>
            <p className="mt-1.5 text-[13px] leading-[1.5] text-ink-2">{t.blurb}</p>
          </motion.a>
        ))}
      </div>
    </section>
  );
}
