// About (about.md): mission, the three pillars, anatomy strip, data & methods,
// the textbook story, credits (rendered live from /img/CREDITS.json), the
// honest fine print, and the closing CTA. Story-surface motion vocabulary:
// word-reveals + gentle whileInView rises, one scrubbed hero parallax max.
// This page is static content — no freshness chips by design (about.md notes).

import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import DataPanel from '@/components/DataPanel';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

// ------------------------------------------------------------------ helpers

function WordReveal({ text, className, delay = 0 }: { text: string; className?: string; delay?: number }) {
  const reduced = useReducedMotion();
  const words = text.split(' ');
  return (
    <span className={cn('inline-block', className)} aria-label={text}>
      {words.map((w, i) => (
        // Space outside the inline-block span (inside, it collapses to zero width).
        <Fragment key={`${w}-${i}`}>
          <motion.span
            aria-hidden
            className="inline-block will-change-transform"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18 }}
            whileInView={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, delay: delay + i * 0.09, ease: EASE }}
          >
            {w}
          </motion.span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </span>
  );
}

function useRise() {
  const reduced = useReducedMotion();
  return (delay = 0, y = 24) =>
    ({
      initial: reduced ? { opacity: 0 } : { opacity: 0, y },
      whileInView: reduced ? { opacity: 1 } : { opacity: 1, y: 0 },
      viewport: { once: true, amount: 0.2 },
      transition: { duration: 0.4, delay, ease: EASE },
    }) as const;
}

/**
 * Image with a graceful fallback chain (primary → fallback → hidden) so the
 * page never renders a broken tile if a library photo is missing.
 */
function SafeImg({ src, fallback, alt, className }: { src: string; fallback: string; alt: string; className?: string }) {
  const [stage, setStage] = useState(0);
  if (stage >= 2) return null;
  return (
    <img
      src={stage === 0 ? src : fallback}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setStage((s) => s + 1)}
    />
  );
}

// -------------------------------------------------------------- Section 1

function Hero() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 1.05]);

  return (
    <section ref={ref} className="relative -mx-4 flex min-h-[48vh] items-center justify-center overflow-hidden md:-mx-6 md:min-h-[55vh]">
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-cover bg-center will-change-transform"
        style={{
          backgroundImage: 'url(/img/ch05-supercell.jpg)',
          scale: reduced ? 1 : scale,
        }}
      />
      {/* 55% darken + feathered bottom edge into --bg-0 */}
      <div aria-hidden className="absolute inset-0" style={{ backgroundColor: 'rgba(10,16,29,0.55)' }} />
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-40"
        style={{ background: 'linear-gradient(to top, var(--bg-0), transparent)' }}
      />
      <div className="relative max-w-[760px] px-4 py-20 text-center">
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
          className="label-caps text-amber"
        >
          About Updraft
        </motion.p>
        <h1 className="mt-4 font-serif text-[40px] leading-[1.05] font-semibold tracking-[-0.02em] text-ink-1 md:text-[56px]">
          <WordReveal text="Free data. Real science. No hype." />
        </h1>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, delay: 0.6 }}
          className="mx-auto mt-5 max-w-[62ch] text-[15px] leading-[1.55] text-ink-2 md:text-[16px]"
        >
          Updraft combines a fifteen-chapter tornado science textbook with professional live analysis tools and an
          honest, free weather service. It exists so that anyone — a curious neighbor, a storm spotter, an emergency
          manager — can see what the atmosphere is doing and understand why.
        </motion.p>
      </div>
    </section>
  );
}

// -------------------------------------------------------------- Section 2

const PILLARS = [
  {
    label: 'Learn',
    icon: '/icons/icon-learn.svg',
    title: 'The Textbook',
    body: 'Fifteen chapters of real atmospheric science, from cumulus to tornadogenesis to survival. The backbone of everything else on the site.',
    link: { to: '/learn', label: 'Browse chapters' },
  },
  {
    label: 'Analyze',
    icon: '/icons/icon-live.svg',
    title: 'The Live Map',
    body: 'Radar, outlooks, warnings, and storm-object probabilities in one instrument — every element explains itself with the relevant chapter physics.',
    link: { to: '/live', label: 'Open Live' },
  },
  {
    label: 'Trust',
    icon: '/icons/icon-status.svg',
    title: 'The Honesty Layer',
    body: "Every number carries its source and age. When a feed lags or dies, Updraft says so and tells you what you're missing.",
    link: { to: '/status', label: 'View status' },
  },
];

function Pillars() {
  const rise = useRise();
  return (
    <section className="grid gap-6 py-16 md:grid-cols-3">
      {PILLARS.map((p, i) => (
        <motion.div key={p.label} {...rise(i * 0.12, 28)}>
          <DataPanel title={p.label} className="group relative h-full overflow-hidden pt-5">
            {/* amber accent bar — draws full width on hover only */}
            <span
              aria-hidden
              className="absolute top-0 left-0 h-[2px] w-10 bg-amber transition-[width] duration-300 group-hover:w-full"
            />
            <img src={p.icon} alt="" width={24} height={24} className="mb-3 opacity-80" />
            <h3 className="font-serif text-[20px] font-semibold tracking-[-0.005em] text-ink-1">{p.title}</h3>
            <p className="mt-2 text-[14px] leading-[1.5] text-ink-2">{p.body}</p>
            <Link
              to={p.link.to}
              className="mt-4 inline-flex items-center gap-1 text-[14px] text-amber transition-colors duration-150 hover:text-amber-hover"
            >
              {p.link.label} <span aria-hidden>→</span>
            </Link>
          </DataPanel>
        </motion.div>
      ))}
    </section>
  );
}

// -------------------------------------------------------------- Section 3

const ANATOMY = [
  { src: '/img/anat-striated.jpg', fallback: '/img/ch06-shear.jpg', caption: 'Striations — rotation made visible', chapter: 5 },
  { src: '/img/anat-wallcloud.jpg', fallback: '/img/ch07-wallcloud.jpg', caption: 'Wall cloud', chapter: 7 },
  { src: '/img/anat-beaverstail.jpg', fallback: '/img/ch12-alley.jpg', caption: "Beaver's tail inflow band", chapter: 5 },
  { src: '/img/anat-flankingline.jpg', fallback: '/img/ch03-cumulus.jpg', caption: 'Flanking line', chapter: 5 },
  { src: '/img/anat-tailcloud.jpg', fallback: '/img/ch08-outlook.jpg', caption: 'Tail cloud', chapter: 7 },
];

function AnatomyStrip() {
  const rise = useRise();
  return (
    <section className="py-8">
      <motion.p {...rise(0)} className="label-caps text-center text-ink-3">
        The subject
      </motion.p>
      <motion.div {...rise(0.1, 48)} className="no-scrollbar -mx-4 mt-6 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6">
        <div className="flex gap-4" style={{ scrollSnapType: 'x proximity' }}>
          {ANATOMY.map((a) => (
            <Link
              key={a.src}
              to={`/learn/chapters/ch${String(a.chapter).padStart(2, '0')}.html`}
              className="group relative w-[280px] shrink-0 cursor-pointer overflow-hidden rounded-panel border border-line md:w-[320px]"
              style={{ scrollSnapAlign: 'start' }}
            >
              <SafeImg
                src={a.src}
                fallback={a.fallback}
                alt={a.caption}
                className="aspect-[16/10] w-full object-cover transition-transform duration-400 group-hover:scale-[1.03]"
              />
              <span
                aria-hidden
                className="absolute inset-0"
                style={{ background: 'linear-gradient(to top, rgba(10,16,29,0.8), transparent 45%)' }}
              />
              <span className="absolute bottom-2.5 left-3 font-mono text-[12px] text-ink-2 transition-colors duration-150 group-hover:text-ink-1">
                {a.caption}
              </span>
            </Link>
          ))}
        </div>
      </motion.div>
    </section>
  );
}

// -------------------------------------------------------------- Section 4

const SOURCES = [
  { name: 'NWS Alerts', role: 'Warning polygons & alert text', domain: 'api.weather.gov', url: 'https://www.weather.gov/documentation/services-web-api' },
  { name: 'NWS Forecast', role: 'Local conditions & hourly forecast', domain: 'api.weather.gov', url: 'https://www.weather.gov/documentation/services-web-api' },
  { name: 'SPC Outlooks', role: 'Convective risk contours', domain: 'spc.noaa.gov', url: 'https://www.spc.noaa.gov/' },
  { name: 'IEM NEXRAD Tiles', role: 'Radar imagery (Iowa State)', domain: 'mesonet.agron.iastate.edu', url: 'https://mesonet.agron.iastate.edu/' },
  { name: 'ProbSevere', role: 'Storm-object probabilities (CIMSS)', domain: 'mrms.ncep.noaa.gov', url: 'https://www.ssc.noaa.gov/ProbSevere/' },
];

function DataAndMethods() {
  const rise = useRise();
  return (
    <section className="grid gap-10 py-16 md:grid-cols-[3fr_2fr]">
      <div>
        <h2 className="font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
          <WordReveal text="Where the data comes from" />
        </h2>
        <motion.div {...rise(0.15, 12)} className="mt-4 space-y-4 text-[15px] leading-[1.55] text-ink-2">
          <p>
            Everything Updraft shows comes from free public sources: NOAA and the National Weather Service
            (api.weather.gov), the Storm Prediction Center, Iowa State University&apos;s Iowa Environmental Mesonet
            radar tile service, and the ProbSevere research feed.
          </p>
          <p>
            Each feed updates on its own cadence — alerts within a minute, outlooks every ten minutes, radar every
            few. Updraft caches aggressively and, when a source fails, keeps the last good data visible with its
            timestamp attached rather than going blank or going silent.
          </p>
          <p className="font-serif text-[17px] italic text-ink-1">
            Nothing here is paywalled, because none of the inputs are.
          </p>
        </motion.div>
      </div>
      <motion.div {...rise(0.1, 16)} className="rounded-panel border border-line bg-ground-1 p-4 md:p-5">
        {SOURCES.map((s, i) => (
          <motion.a
            key={s.name}
            {...rise(0.1 + i * 0.06, 16)}
            href={s.url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-3 border-b border-line py-3 transition-colors duration-150 last:border-b-0 hover:bg-ground-2"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-ink-1">{s.name}</span>
              <span className="block text-[13px] text-ink-2">{s.role}</span>
              <span className="block font-mono text-[12px] text-ink-3">{s.domain}</span>
            </span>
            <img src="/icons/icon-external.svg" alt="" width={16} height={16} className="shrink-0 opacity-60" />
          </motion.a>
        ))}
      </motion.div>
    </section>
  );
}

// -------------------------------------------------------------- Section 5



// -------------------------------------------------------------- Section 6

function TextbookStory() {
  const rise = useRise();
  const reduced = useReducedMotion();
  return (
    <section className="mx-auto max-w-[720px] py-16">
      <h2 className="font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
        <WordReveal text="It started as a book." />
      </h2>
      <motion.div {...rise(0.1, 12)} className="mt-4 space-y-4 text-[15px] leading-[1.55] text-ink-2">
        <p>
          The fifteen-chapter interactive textbook came first and found its readers: people who wanted to understand
          what they were seeing in the sky, not just be told to take cover. Updraft grows that book into a platform
          where the science isn&apos;t adjacent to the tools but embedded in them.
        </p>
        <p>
          Every warning polygon, every shear value, every probability opens the chapter that explains it, at the depth
          you choose — plain language, applied, or technical.
        </p>
      </motion.div>

      <motion.figure
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
        whileInView={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        viewport={{ once: true, amount: 0.3 }}
        transition={{ duration: 0.4, ease: EASE }}
        className="mt-8"
      >
        <div className="grid grid-cols-2 gap-3">
          <SafeImg
            src="/img/tuscaloosa-tds-z.jpg"
            fallback="/img/ch13-warning.jpg"
            alt="Radar reflectivity during the Tuscaloosa tornado"
            className="w-full rounded-panel border border-line object-cover"
          />
          <SafeImg
            src="/img/tuscaloosa-tds-srm.jpg"
            fallback="/img/ch07-wallcloud.jpg"
            alt="Storm-relative velocity during the Tuscaloosa tornado"
            className="w-full rounded-panel border border-line object-cover"
          />
        </div>
        <motion.figcaption
          initial={{ opacity: 0, y: 8 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.3, delay: 0.1, ease: EASE }}
          className="mt-2 font-mono text-[12px] text-ink-3"
        >
          Reflectivity and velocity during the Tuscaloosa tornado — Chapter 10.
        </motion.figcaption>
      </motion.figure>

      <motion.div {...rise(0.15, 12)}>
        <Link
          to="/learn"
          className="mt-6 inline-flex h-10 cursor-pointer items-center rounded-chip border border-amber px-4 text-[14px] font-medium text-amber transition-colors duration-150 hover:bg-amber-dim"
        >
          Start reading →
        </Link>
      </motion.div>
    </section>
  );
}

// -------------------------------------------------------------- Section 7

interface CreditEntry {
  file?: string;
  title?: string;
  agency?: string;
  credit_line?: string;
  license_basis?: string;
  skipped?: string;
}

function Credits() {
  const rise = useRise();
  const [entries, setEntries] = useState<CreditEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/img/CREDITS.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: CreditEntry[]) => {
        if (!cancelled) setEntries(Array.isArray(d) ? d : []);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const credited = (entries ?? []).filter((e) => e.credit_line);
  const skipped = (entries ?? []).filter((e) => e.skipped);

  return (
    <motion.section {...rise(0, 20)} className="py-8">
      <DataPanel title="Imagery & data credits">
        {entries === null ? (
          <p className="text-[14px] text-ink-3">Loading credits…</p>
        ) : (
          <>
            <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
              {credited.map((e) => (
                <div key={e.file ?? e.title}>
                  <p className="font-mono text-[12px] text-ink-3">{e.file}</p>
                  <p className="mt-0.5 text-[13px] leading-[1.5] text-ink-2">{e.title}</p>
                  <p className="mt-0.5 text-[12px] leading-[1.4] text-ink-3">
                    {e.credit_line}
                    {e.license_basis ? ` · ${e.license_basis}` : ''}
                  </p>
                </div>
              ))}
            </div>
            {skipped.length > 0 && (
              <div className="mt-6 border-t border-line pt-4">
                <p className="label-caps text-ink-3">Considered and deliberately not used</p>
                <ul className="mt-2 space-y-2">
                  {skipped.map((e) => (
                    <li key={e.file} className="text-[12px] leading-[1.5] text-ink-3">
                      <span className="font-mono">{e.file}</span> — {e.skipped}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <p className="mt-6 border-t border-line pt-4 text-[13px] leading-[1.5] text-ink-2">
          Alert, forecast, outlook, and radar data: NOAA / National Weather Service / Storm Prediction Center / Iowa
          Environmental Mesonet (Iowa State University) / ProbSevere (CIMSS). Basemap: CARTO &amp; OpenStreetMap
          contributors.
        </p>
      </DataPanel>
    </motion.section>
  );
}

// ------------------------------------------------------- Sections 7 & 8

function FinePrint() {
  const rise = useRise();
  return (
    <motion.section {...rise(0, 20)} className="mx-auto max-w-[720px] py-12">
      <div className="rounded-panel border border-line-strong bg-ground-1 p-6 md:p-8">
        <h2 className="font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
          The honest fine print.
        </h2>
        <p className="mt-4 text-[15px] leading-[1.55] text-ink-2">
          Updraft is an educational and analysis tool. It is not an official warning source. When severe weather
          threatens, rely on Wireless Emergency Alerts, NOAA Weather Radio, local media, and officials — then come
          back here to understand what&apos;s happening and why.
        </p>
        <p className="mt-6 font-mono text-[12px] text-ink-3">
          BUILT ON PUBLIC DATA · NO TRACKING · NO ADS · NO ACCOUNT REQUIRED
        </p>
      </div>
    </motion.section>
  );
}

function Closing() {
  const rise = useRise();
  return (
    <section className="py-20 text-center">
      <h2 className="font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 md:text-[40px]">
        <WordReveal text="See the storm. Understand it too." />
      </h2>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
        <motion.div {...rise(0.2, 16)}>
          <Link
            to="/live"
            className="inline-flex h-11 cursor-pointer items-center rounded-chip bg-amber px-5 text-[15px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
          >
            Open the Live Map →
          </Link>
        </motion.div>
        <motion.div {...rise(0.3, 16)}>
          <Link
            to="/learn/chapters/ch01.html"
            className="inline-flex h-11 cursor-pointer items-center rounded-chip border border-line px-5 text-[15px] font-medium text-ink-1 transition-colors duration-150 hover:border-line-strong hover:bg-ground-2"
          >
            Read Chapter 1 →
          </Link>
        </motion.div>
      </div>
    </section>
  );
}

// --------------------------------------------------------------------- page

export default function About() {
  return (
    <div>
      <Hero />
      <Pillars />
      <AnatomyStrip />
      <DataAndMethods />
      <TextbookStory />
      <Credits />
      <FinePrint />
      <Closing />
    </div>
  );
}
