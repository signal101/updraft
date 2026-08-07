// StatusSourceTable — Status page core (status.md §2): a real scannable table
// on desktop, per-source cards on mobile. Row click opens the detail drawer.

import { motion, useReducedMotion } from 'framer-motion';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import ThreatBadge from '@/components/ThreatBadge';
import { STATE_COLOR } from '@/components/StatusDetailDrawer';
import type { SourceCheckState, StatusRow } from '@/components/StatusProbes';
import { relativeTime, formatUtcTime } from '@/lib/format';
import { cadenceLabel } from '@/lib/freshness';
import { useNow } from '@/hooks/useNow';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const STATE_LABEL: Record<SourceCheckState, string> = {
  ok: 'OPERATIONAL',
  degraded: 'DEGRADED',
  down: 'DOWN',
  unknown: 'UNVERIFIED',
};

export function StatePill({ state }: { state: SourceCheckState }) {
  return <ThreatBadge label={STATE_LABEL[state]} color={STATE_COLOR[state]} />;
}

function LastOkCell({ lastOk }: { lastOk: string | null }) {
  const now = useNow(30_000);
  if (!lastOk) return <span className="font-mono text-[13px] text-ink-3">never</span>;
  return (
    <span className="font-mono text-[13px] whitespace-nowrap text-ink-2">
      {formatUtcTime(lastOk)} <span className="text-ink-3">· {relativeTime(lastOk, now)}</span>
    </span>
  );
}

export interface StatusSourceTableProps {
  rows: StatusRow[];
  onSelect: (row: StatusRow) => void;
}

export default function StatusSourceTable({ rows, onSelect }: StatusSourceTableProps) {
  const reduced = useReducedMotion();

  const rise = (i: number) => ({
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 16 },
    whileInView: reduced ? { opacity: 1 } : { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.2 },
    transition: { duration: 0.3, delay: i * 0.05, ease: EASE },
  });

  return (
    <>
      {/* Desktop table */}
      <motion.div {...rise(0)} className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow className="border-line hover:bg-transparent">
              <TableHead className="label-caps text-ink-3">Source</TableHead>
              <TableHead className="label-caps text-ink-3">State</TableHead>
              <TableHead className="label-caps text-ink-3">Last success</TableHead>
              <TableHead className="label-caps text-ink-3">Latency</TableHead>
              <TableHead className="label-caps text-ink-3">Cadence</TableHead>
              <TableHead className="label-caps w-[34%] text-ink-3">What you lose if down</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow
                key={r.id}
                onClick={() => onSelect(r)}
                className="cursor-pointer border-line transition-colors duration-150 hover:bg-ground-2"
              >
                <TableCell>
                  <p className="text-[14px] font-semibold text-ink-1">{r.name}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-3">{r.endpoint}</p>
                </TableCell>
                <TableCell>
                  <StatePill state={r.state} />
                </TableCell>
                <TableCell>
                  <LastOkCell lastOk={r.lastOk} />
                </TableCell>
                <TableCell className="font-mono text-[13px] text-ink-2">
                  {r.latencyMs != null ? `${r.latencyMs}ms` : <span className="text-ink-3">—</span>}
                </TableCell>
                <TableCell className="font-mono text-[12px] whitespace-nowrap text-ink-3">
                  {cadenceLabel(r.cadenceSec)}
                  {r.browserDirect ? ' · browser' : ''}
                </TableCell>
                <TableCell className="text-[13px] leading-[1.5] text-ink-2">{r.lose}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </motion.div>

      {/* Mobile cards */}
      <div className="space-y-3 md:hidden">
        {rows.map((r, i) => (
          <motion.button
            key={r.id}
            type="button"
            onClick={() => onSelect(r)}
            {...rise(i)}
            className="block w-full cursor-pointer rounded-chip border border-line bg-ground-2 p-4 text-left transition-colors duration-150 hover:border-line-strong"
          >
            {/* min-w-0 + truncate on the endpoint keeps the nowrap OPERATIONAL
                pill inside the card at 390px (v10.6 — it overflowed by 6px). */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-ink-1">{r.name}</p>
                <p className="mt-0.5 truncate font-mono text-[11px] text-ink-3">{r.endpoint}</p>
              </div>
              <StatePill state={r.state} />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2">
              <div>
                <dt className="label-caps text-[10px] text-ink-3">Last success</dt>
                <dd className="mt-0.5"><LastOkCell lastOk={r.lastOk} /></dd>
              </div>
              <div>
                <dt className="label-caps text-[10px] text-ink-3">Latency</dt>
                <dd className="mt-0.5 font-mono text-[13px] text-ink-2">{r.latencyMs != null ? `${r.latencyMs}ms` : '—'}</dd>
              </div>
              <div>
                <dt className="label-caps text-[10px] text-ink-3">Cadence</dt>
                <dd className="mt-0.5 font-mono text-[12px] text-ink-3">{cadenceLabel(r.cadenceSec)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[13px] leading-[1.5] text-ink-2">{r.lose}</p>
          </motion.button>
        ))}
      </div>
    </>
  );
}
