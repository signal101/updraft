// StatusDetailDrawer — Status page row detail (status.md §2 interactions):
// right sheet with a 24h-style uptime bar built from the browser-observed
// check history, the last 10 checks as a mono log, the endpoint, an upstream
// link, and the Updraft features that depend on the feed.

import { Link } from 'react-router';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import ThreatBadge from '@/components/ThreatBadge';
import type { CheckRecord, SourceCheckState, StatusRow } from '@/components/StatusProbes';
import { cn } from '@/lib/utils';

const STATE_LABEL: Record<SourceCheckState, string> = {
  ok: 'OPERATIONAL',
  degraded: 'DEGRADED',
  down: 'DOWN',
  unknown: 'UNVERIFIED',
};

export const STATE_COLOR: Record<SourceCheckState, string> = {
  ok: 'var(--ok)',
  degraded: 'var(--aging)',
  down: 'var(--down)',
  unknown: 'var(--unknown)',
};

const BLOCK_MS = 15 * 60_000;
const BLOCKS = 96; // 96 × 15min = 24h window

const pad = (n: number) => String(n).padStart(2, '0');
/** "19:41:02Z" */
function utcHms(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`;
}

function UptimeBar({ records }: { records: CheckRecord[] }) {
  const now = Date.now();
  const windowStart = now - BLOCKS * BLOCK_MS;
  const inWindow = records.filter((r) => r.t >= windowStart - BLOCK_MS);

  const blocks = Array.from({ length: BLOCKS }, (_, i) => {
    const blockEnd = windowStart + (i + 1) * BLOCK_MS;
    // latest observation at or before the end of this block
    let state: SourceCheckState = 'unknown';
    for (let j = inWindow.length - 1; j >= 0; j--) {
      if (inWindow[j].t <= blockEnd) {
        state = inWindow[j].state;
        break;
      }
    }
    return { blockEnd, state };
  });

  return (
    <div>
      <div className="flex gap-[2px]" role="img" aria-label="Observed uptime over the last 24 hours">
        {blocks.map((b, i) => (
          <span
            key={i}
            title={`${utcHms(b.blockEnd - BLOCK_MS)}–${utcHms(b.blockEnd)} · ${STATE_LABEL[b.state]}`}
            className={cn('h-8 flex-1 rounded-[2px]', b.state === 'unknown' && 'opacity-40')}
            style={{ backgroundColor: b.state === 'unknown' ? 'var(--bg-3)' : STATE_COLOR[b.state] }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[11px] text-ink-3">
        <span>{utcHms(windowStart)}</span>
        <span>NOW {utcHms(now)}</span>
      </div>
      <p className="mt-2 text-[12px] leading-[1.5] text-ink-3">
        Observed by your browser while Updraft is open. Gray blocks are time before your first visit or with the tab
        closed — not verified uptime.
      </p>
    </div>
  );
}

export interface StatusDetailDrawerProps {
  source: StatusRow | null;
  records: CheckRecord[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function StatusDetailDrawer({ source, records, open, onOpenChange }: StatusDetailDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto border-line bg-ground-1 sm:max-w-[420px]">
        {source && (
          <>
            <SheetHeader>
              <div className="flex items-center gap-3">
                <SheetTitle className="font-serif text-[24px] font-semibold tracking-[-0.01em] text-ink-1">
                  {source.name}
                </SheetTitle>
                <ThreatBadge label={STATE_LABEL[source.state]} color={STATE_COLOR[source.state]} />
              </div>
              <SheetDescription className="text-[13px] text-ink-2">
                {source.browserDirect
                  ? 'Checked directly from your browser — this feed never touches the Updraft server.'
                  : 'Checked by the Updraft server every 30s against its expected cadence.'}
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-6 px-4 pb-6">
              <section>
                <p className="label-caps mb-2 text-ink-3">Uptime · last 24h (observed)</p>
                <UptimeBar records={records} />
              </section>

              <section>
                <p className="label-caps mb-2 text-ink-3">Last checks</p>
                {records.length === 0 ? (
                  <p className="font-mono text-[12px] text-ink-3">no checks recorded yet this session</p>
                ) : (
                  <ul className="space-y-1 font-mono text-[12px] text-ink-2">
                    {records.slice(-10).reverse().map((r) => (
                      <li key={r.t} className="flex items-center gap-2">
                        <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: STATE_COLOR[r.state] }} aria-hidden />
                        <span>{utcHms(r.t)}</span>
                        <span style={{ color: STATE_COLOR[r.state] }}>{STATE_LABEL[r.state]}</span>
                        <span className="ml-auto text-ink-3">{r.latencyMs != null ? `${r.latencyMs}ms` : '—'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <p className="label-caps mb-2 text-ink-3">Endpoint</p>
                <code className="block rounded-chip bg-ground-2 px-3 py-2 font-mono text-[12px] break-all text-ink-2 select-all">
                  {source.endpoint}
                </code>
                <a
                  href={source.upstreamUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover"
                >
                  Upstream source <span aria-hidden>↗</span>
                </a>
              </section>

              <section>
                <p className="label-caps mb-2 text-ink-3">Powers</p>
                <div className="flex flex-wrap gap-2">
                  {source.powers.map((p) => (
                    <Link
                      key={p.label}
                      to={p.to}
                      className="rounded-full border border-line px-2.5 py-1 text-[12px] font-medium text-ink-2 transition-colors duration-150 hover:border-line-strong hover:bg-ground-2 hover:text-ink-1"
                    >
                      {p.label}
                    </Link>
                  ))}
                </div>
                <p className="mt-3 text-[13px] leading-[1.5] text-ink-2">{source.lose}</p>
                {source.learnChapter != null && (
                  <Link
                    to={`/learn/chapters/ch${String(source.learnChapter).padStart(2, '0')}.html`}
                    className="mt-2 inline-flex items-center gap-1 text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover"
                  >
                    Read Chapter {source.learnChapter} for the science <span aria-hidden>→</span>
                  </Link>
                )}
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
