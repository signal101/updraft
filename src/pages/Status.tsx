// Status (status.md): per-source data health, first-class. Server-proxied
// feeds come from `useHealth()` (tRPC weather.health); the two browser-direct
// feeds (NWS point forecast, IEM NEXRAD tiles) are probed from this page so
// all five sources appear. If the health aggregation itself fails, the page
// renders its designed own-failure mode — honesty applies to the honesty page.

import { Fragment, useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import DataPanel from '@/components/DataPanel';
import FreshnessChip from '@/components/FreshnessChip';
import StatusSourceTable from '@/components/StatusSourceTable';
import StatusDetailDrawer from '@/components/StatusDetailDrawer';
import { useBrowserProbes, useStatusHistory } from '@/components/StatusProbes';
import type { StatusRow } from '@/components/StatusProbes';
import { useHealth } from '@/lib/server';
import type { HealthSource } from '@/lib/server';
import { formatUtcTime } from '@/lib/format';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

// ------------------------------------------------------------- row assembly

type RowSeed = Pick<StatusRow, 'id' | 'name' | 'endpoint' | 'upstreamUrl' | 'powers' | 'lose' | 'learnChapter'>;

const SERVER_ROWS: RowSeed[] = [
  {
    id: 'nws-alerts',
    name: 'NWS Alerts',
    endpoint: 'api.weather.gov/alerts/active',
    upstreamUrl: 'https://www.weather.gov/documentation/services-web-api',
    powers: [
      { label: 'Live warning polygons', to: '/live' },
      { label: 'Home alert card', to: '/' },
    ],
    lose: 'Warning polygons and local alerts stop updating. Cached warnings remain visible, marked with their age.',
    learnChapter: 13,
  },
  {
    id: 'spc-outlook',
    name: 'SPC Outlooks',
    endpoint: 'spc.noaa.gov/products/outlook',
    upstreamUrl: 'https://www.spc.noaa.gov/products/outlook/',
    powers: [
      { label: 'Home threat panel', to: '/' },
      { label: 'Live outlook contours', to: '/live' },
    ],
    lose: "Risk contours and today's threat summary show the last issuance, clearly dated.",
    learnChapter: 8,
  },
  {
    id: 'probsevere',
    name: 'ProbSevere',
    endpoint: 'mrms.ncep.noaa.gov/ProbSevere',
    upstreamUrl: 'https://www.ssc.noaa.gov/ProbSevere/',
    powers: [
      { label: 'Live storm objects', to: '/live' },
      { label: 'Probability readouts', to: '/live' },
    ],
    lose: 'Storm objects disappear; warnings and radar still work.',
    learnChapter: 12,
  },
  {
    id: 'spc-watch',
    name: 'SPC Watches',
    endpoint: 'spc.noaa.gov/products/spcwwrss.xml',
    upstreamUrl: 'https://www.spc.noaa.gov/products/watch/',
    powers: [
      { label: 'Home watch counts', to: '/' },
      { label: 'Live nav watch dot', to: '/live' },
    ],
    lose: 'Watch counts and the Live indicator stop updating; warnings and radar are unaffected.',
  },
];

function buildRows(healthSources: HealthSource[] | null, probes: ReturnType<typeof useBrowserProbes>): StatusRow[] {
  const byId = new Map((healthSources ?? []).map((s) => [s.id, s]));
  const serverRows: StatusRow[] = SERVER_ROWS.map((seed) => {
    const h = byId.get(seed.id as HealthSource['id']);
    return {
      ...seed,
      state: h ? h.state : 'unknown',
      lastOk: h?.lastOk ?? null,
      latencyMs: h?.latencyMs ?? null,
      cadenceSec: h?.cadenceSec ?? 60,
      detail: h?.detail,
    };
  });

  // Insert browser-direct rows in the designed order: NWS Forecast after
  // NWS Alerts, IEM Radar before ProbSevere.
  const nwsForecast: StatusRow = {
    id: 'nws-forecast',
    name: 'NWS Forecast',
    endpoint: 'api.weather.gov/points · browser-direct',
    upstreamUrl: 'https://www.weather.gov/documentation/services-web-api',
    powers: [
      { label: 'Home current conditions', to: '/' },
      { label: 'Hourly strip', to: '/' },
    ],
    lose: 'Local temperature and hourly forecast freeze at last update.',
    browserDirect: true,
    ...probes.nwsForecast,
  };
  const iemRadar: StatusRow = {
    id: 'iem-radar',
    name: 'IEM Radar',
    endpoint: 'mesonet.agron.iastate.edu · browser-direct tiles',
    upstreamUrl: 'https://mesonet.agron.iastate.edu/ogc/',
    powers: [{ label: 'Live radar loop', to: '/live' }],
    lose: 'Radar loop pauses on the final frame; the map labels the pause time.',
    browserDirect: true,
    ...probes.iemRadar,
  };

  const [alerts, outlook, probsevere, watch] = serverRows;
  return [alerts, nwsForecast, outlook, iemRadar, probsevere, watch];
}

// ------------------------------------------------------------------ verdict

function Verdict({ rows }: { rows: StatusRow[] }) {
  const reduced = useReducedMotion();
  const down = rows.filter((r) => r.state === 'down').length;
  const degraded = rows.filter((r) => r.state === 'degraded').length;

  let words: Array<{ text: string; className?: string }>;
  if (down > 0) {
    words = [
      { text: down === 1 ? 'One' : String(down) },
      { text: down === 1 ? 'source' : 'sources' },
      { text: 'down.', className: 'text-down' },
    ];
  } else if (degraded > 0) {
    words = [
      { text: degraded === 1 ? 'One' : String(degraded) },
      { text: degraded === 1 ? 'source' : 'sources' },
      { text: 'degraded.', className: 'text-aging' },
    ];
  } else {
    words = [{ text: 'All' }, { text: 'systems' }, { text: 'operational.', className: 'text-ok' }];
  }

  return (
    <h1
      className="font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 md:text-[40px]"
      aria-label={words.map((w) => w.text).join(' ')}
    >
      {words.map((w, i) => (
        // Space outside the inline-block span (a trapped nbsp renders but
        // makes the whole headline unwrappable).
        <Fragment key={w.text}>
          <motion.span
            aria-hidden
            className={cn('inline-block will-change-transform', w.className)}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: i * 0.07, ease: EASE }}
          >
            {w.text}
          </motion.span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </h1>
  );
}

// --------------------------------------------------------------------- page

export default function Status() {
  const reduced = useReducedMotion();
  const healthQ = useHealth();
  const probes = useBrowserProbes();
  const { history, record } = useStatusHistory();
  const [selected, setSelected] = useState<StatusRow | null>(null);
  const now = useNow(30_000);

  // Own-failure mode: the aggregation endpoint itself is unreachable.
  const aggregatorDown = healthQ.isError && !healthQ.data;

  const rows = useMemo(
    () => buildRows(aggregatorDown ? null : (healthQ.data?.sources ?? null), probes),
    [aggregatorDown, healthQ.data, probes],
  );

  // Record browser-observed history whenever a check snapshot lands.
  useEffect(() => {
    if (aggregatorDown) return;
    const checks: Record<string, (typeof rows)[number]> = {};
    for (const r of rows) if (r.state !== 'unknown') checks[r.id] = r;
    if (Object.keys(checks).length > 0) record(checks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, aggregatorDown]);

  const rise = (delay = 0) => ({
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 20 },
    whileInView: reduced ? { opacity: 1 } : { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.2 },
    transition: { duration: 0.4, delay, ease: EASE },
  });

  return (
    <div>
      {/* Section 1 — header / overall verdict */}
      <section className="border-b border-line pt-12 pb-8">
        <div className="flex flex-wrap items-start justify-between gap-8">
          <div className="max-w-[640px]">
            <p className="label-caps text-ink-3">Data source health</p>
            <div className="mt-3">
              <Verdict rows={rows} />
            </div>
            <p className="mt-3 text-[14px] leading-[1.5] text-ink-2">
              Updraft is honest about its plumbing. Every feed below is checked continuously; when something lags, the
              maps and panels it powers say so — and say what you&apos;re missing.
            </p>
            <p className="mt-4 font-mono text-[13px] text-ink-3">
              LAST CHECK {healthQ.dataUpdatedAt ? formatUtcTime(healthQ.dataUpdatedAt) : '—'} · CHECK CYCLE 30s · PAGE
              AUTO-REFRESHES
            </p>
          </div>
          {/* quick-glance mini chips, one per source */}
          <div className="flex flex-row flex-wrap gap-2 lg:flex-col lg:items-end">
            {rows.map((r, i) => (
              <motion.div
                key={r.id}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
                animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.15 + i * 0.05, ease: EASE }}
              >
                <FreshnessChip
                  source={r.name}
                  lastOk={r.lastOk}
                  cadenceSec={r.cadenceSec}
                  stale={r.state === 'down'}
                  affects={r.lose}
                />
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Own-failure banner (status.md page-level notes) */}
      {aggregatorDown && (
        <div className="mt-6 rounded-panel border border-line-strong bg-ground-1 p-4">
          <p className="text-[15px] font-medium text-ink-1">Status checks unavailable — treat all sources as unverified.</p>
          <p className="mt-1 text-[13px] text-ink-2">
            The server health aggregation is not responding. Browser-direct feeds below are still probed live from
            your connection; everything else is marked UNVERIFIED until the aggregator recovers.
          </p>
        </div>
      )}

      {/* Section 2 — source health table */}
      <section className="py-8">
        <DataPanel title="Source health" contentClassName="mt-2 -mx-2 md:mx-0">
          <StatusSourceTable rows={rows} onSelect={setSelected} />
        </DataPanel>
        <p className="mt-3 font-mono text-[12px] text-ink-3">
          Select a row for observed uptime, recent checks, and endpoint details. Browser-direct rows are probed from
          your connection, not the server.
        </p>
      </section>

      {/* Section 3 — incident notes + degraded mode explainer */}
      <section className="grid gap-6 pb-8 md:grid-cols-2">
        <motion.div {...rise(0)}>
          <DataPanel title="Current notes">
            <p className="text-[14px] text-ink-3">No active notes.</p>
          </DataPanel>
        </motion.div>
        <motion.div {...rise(0.1)}>
          <DataPanel title="How degraded mode works">
            <ul className="space-y-3">
              {[
                'Cached data stays visible with age labels attached.',
                'Panels never go blank — a failed feed shows its last good data, dated.',
                "The Live map banners any feed that affects what you're seeing.",
              ].map((line) => (
                <li key={line} className="flex items-start gap-2.5 text-[14px] leading-[1.5] text-ink-2">
                  <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-amber" aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
          </DataPanel>
        </motion.div>
      </section>

      {/* Section 4 — freshness doctrine */}
      <section className="mx-auto max-w-[640px] py-16 text-center">
        <h2 className="font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
          {['Freshness', 'is', 'a', 'feature,', 'not', 'a', 'footnote.'].map((w, i) => (
            <Fragment key={w}>
              <motion.span
                aria-hidden
                className="inline-block will-change-transform"
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
                whileInView={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ duration: 0.4, delay: i * 0.06, ease: EASE }}
              >
                {w}
              </motion.span>
              {i < 6 ? ' ' : null}
            </Fragment>
          ))}
        </h2>
        <motion.p {...rise(0.2)} className="mt-4 text-[15px] leading-[1.55] text-ink-2">
          Every panel on Updraft carries a small chip showing its source and age. Green means normal cadence. Amber
          means it&apos;s running late. Red means it&apos;s down and you&apos;re looking at the last good data — with
          its timestamp attached. We&apos;d rather show you old data honestly than new-looking data falsely.
        </motion.p>
        <div className="mt-8 flex flex-wrap items-start justify-center gap-6">
          {[
            {
              caption: 'Fresh — inside expected cadence',
              chip: <FreshnessChip source="SPC" lastOk={now - 20_000} cadenceSec={60} />,
            },
            {
              caption: 'Aging — running late',
              chip: <FreshnessChip source="SPC" lastOk={now - 90_000} cadenceSec={60} />,
            },
            {
              caption: 'Stale — down; last good shown',
              chip: <FreshnessChip source="SPC" lastOk={now - 3 * 3_600_000} cadenceSec={60} stale affects="risk contours" />,
            },
          ].map((s, i) => (
            <motion.figure key={s.caption} {...rise(0.3 + i * 0.15)} className="flex flex-col items-center gap-2">
              {s.chip}
              <figcaption className="max-w-[160px] text-[12px] leading-[1.4] text-ink-3">{s.caption}</figcaption>
            </motion.figure>
          ))}
        </div>
      </section>

      <StatusDetailDrawer
        source={selected}
        records={selected ? (history[selected.id] ?? []) : []}
        open={selected != null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      />
    </div>
  );
}
