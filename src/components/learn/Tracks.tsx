import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import WordReveal, { EASE } from '@/components/learn/WordReveal';
import { chapterHref, TRACK_I, TRACK_II } from '@/components/learn/data';
import type { Chapter } from '@/components/learn/data';
import { cn } from '@/lib/utils';

// learn.md §2 — How the Book Is Organized: two track cards with real anatomy
// banner imagery, chapter-count chip, and a mini dot-row (one dot per chapter,
// each dot a real link with the chapter number as its tooltip).

interface TrackDef {
  label: string;
  name: string;
  range: string;
  blurb: string;
  banner: string;
  chapters: Chapter[];
}

const TRACKS: TrackDef[] = [
  {
    label: 'Track I',
    name: 'The Storm',
    range: 'CH 1–8',
    blurb: 'From a single cumulus to a rotating supercell — the ingredients, the shear, the lifecycle.',
    banner: '/img/anat-striated.jpg',
    chapters: TRACK_I,
  },
  {
    label: 'Track II',
    name: 'The Tornado',
    range: 'CH 9–15',
    blurb: 'Tornadogenesis, tornado types, historic outbreaks, forecasting, warnings, and survival.',
    banner: '/img/ch09-multivortex.jpg',
    chapters: TRACK_II,
  },
];

function TrackCard({ track, index }: { track: TrackDef; index: number }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  // Banner parallax ±10px scrubbed against the card's scroll-through.
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const bannerY = useTransform(scrollYProgress, [0, 1], reduced ? [0, 0] : [-10, 10]);

  const first = track.chapters[0];

  return (
    <motion.div
      ref={ref}
      className="group relative overflow-hidden rounded-panel border border-line bg-ground-1 transition-colors duration-150 hover:border-line-strong"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 32 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.5, delay: index * 0.12, ease: EASE }}
    >
      {/* Whole card opens the track's first chapter; dot links sit above. */}
      <a
        href={chapterHref(first.n)}
        className="absolute inset-0 z-[1] cursor-pointer rounded-panel"
        aria-label={`${track.label} — ${track.name}: start Chapter ${first.n}, ${first.title}`}
      />

      {/* 16:6 banner, darkened 45%, gentle hover scale */}
      <div className="relative aspect-[16/6] overflow-hidden">
        <motion.img
          src={track.banner}
          alt=""
          style={{ y: bannerY }}
          className="h-full w-full scale-[1.08] object-cover transition-transform duration-[400ms] group-hover:scale-[1.1]"
          loading="lazy"
          decoding="async"
        />
        <div className="absolute inset-0" style={{ backgroundColor: 'rgba(10,16,29,0.45)' }} aria-hidden />
        <span className="absolute left-4 top-4 rounded-full border border-amber bg-[#0A101D]/70 px-3 py-1 font-mono text-[12px] font-medium tracking-[0.02em] text-amber">
          {track.range}
        </span>
      </div>

      <div className="p-6 md:p-8">
        <p className="label-caps text-ink-3">{track.label}</p>
        <h3 className="mt-2 font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
          {track.name}
        </h3>
        <p className="mt-2 max-w-[52ch] text-[13px] leading-[1.5] text-ink-2 md:text-[14px]">{track.blurb}</p>

        {/* Mini chapter dot-row — staggered in, each dot links to its chapter */}
        <div className="relative z-[2] mt-5 flex items-center gap-2" aria-label={`${track.label} chapters`}>
          {track.chapters.map((c, i) => (
            <motion.a
              key={c.n}
              href={chapterHref(c.n)}
              title={`Chapter ${c.n} — ${c.title}`}
              aria-label={`Chapter ${c.n} — ${c.title}`}
              className={cn(
                'size-2.5 cursor-pointer rounded-full bg-line-strong transition-colors duration-150 hover:bg-amber',
              )}
              initial={{ opacity: 0, scale: 0.4 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.3, delay: index * 0.12 + 0.25 + i * 0.04, ease: EASE }}
            />
          ))}
          <span className="ml-2 font-mono text-[12px] text-ink-3">
            {track.chapters.length} chapters
          </span>
        </div>
      </div>
    </motion.div>
  );
}

export default function Tracks() {
  return (
    <section id="tracks" aria-label="How the book is organized" className="scroll-mt-16 py-16 md:py-24">
      <p className="label-caps text-amber">How the book is organized</p>
      <h2 className="mt-3 max-w-[22ch] font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 md:text-[40px]">
        <WordReveal text="Two tracks. One storm system." />
      </h2>
      {/* Why two tracks */}
      <p className="mt-4 max-w-[64ch] text-[14px] leading-[1.55] text-ink-2 md:text-[15px]">
        You can't understand the tornado without the storm that builds it. Track I assembles the
        supercell piece by piece; Track II follows the vortex itself — formation, types, ratings,
        warnings, survival. The book is linear; the tracks are simply its two acts.
      </p>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        {TRACKS.map((t, i) => (
          <TrackCard key={t.label} track={t} index={i} />
        ))}
      </div>
    </section>
  );
}
