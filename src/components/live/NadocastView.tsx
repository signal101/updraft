// NadocastView (v16) — the NADOCAST mode's FULL-SCREEN viewer. NADOCAST
// (brianhempel/nadocast, MIT) publishes cloud-calibrated ML CONUS
// probabilities (tornado / sig tornado / hail / sig hail / wind / sig wind)
// as non-georeferenced CONUS plots — this mode owns the whole content area
// (no map). Upstream is HTTP-only with no CORS, so images come through our
// /api/nadocast/img proxy; the latest runs are discovered server-side from
// the data.nadocast.com listing (windows differ per run — 12Z carries
// f02-23/f24-47, 0Z f12-35, 18Z f02-17 — so the run picker uses the
// manifest's per-run window lists). Honest states throughout: unavailable
// archive, field not published for this run (with a jump back to the latest
// published run), retryable network failure.

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';

import { Spinner } from '@/components/ui/spinner';
import { trpc } from '@/providers/trpc';
import { cn } from '@/lib/utils';

const FIELD_LABELS: Array<{ id: string; label: string }> = [
  { id: 'tornado', label: 'Tornado' },
  { id: 'sig_tornado', label: 'Sig tornado' },
  { id: 'hail', label: 'Hail' },
  { id: 'sig_hail', label: 'Sig hail' },
  { id: 'wind', label: 'Wind' },
  { id: 'sig_wind', label: 'Sig wind' },
];

const MODEL_LABELS: Array<{ id: string; label: string }> = [
  { id: '2022_models', label: '2022 models (calibrated)' },
  { id: '2024_preliminary_models', label: '2024 preliminary' },
];

/** Day-window label: the 12Z run's f02-23 is the canonical "Day 1". */
function windowLabel(win: string, idx: number): string {
  const day = idx === 0 ? 'Day 1' : idx === 1 ? 'Day 2' : `Window ${idx + 1}`;
  return `${day} · f${win.replace('-', '–')}`;
}

function formatRunDate(date: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const y = date.slice(0, 4);
  const m = Number(date.slice(4, 6));
  const d = Number(date.slice(6, 8));
  return `${months[m - 1]} ${d}, ${y}`;
}

/** 't12z' → '12Z'. */
function runChipLabel(run: string): string {
  const m = /^t(\d{1,2})z$/.exec(run);
  return m ? `${Number(m[1])}Z` : run.toUpperCase();
}

function Chip({
  selected,
  onClick,
  children,
  title,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      title={title}
      onClick={onClick}
      className={cn(
        'cursor-pointer rounded-chip border px-3 py-1.5 font-mono text-[11px] tracking-wide transition-colors',
        selected
          ? 'border-amber/50 bg-amber-dim text-amber'
          : 'border-line text-ink-3 hover:border-ink-3/50 hover:text-ink-1',
      )}
    >
      {children}
    </button>
  );
}

function ChipGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5" role="tablist" aria-label={label}>
      <span className="label-caps mr-0.5 text-ink-3">{label}</span>
      {children}
    </div>
  );
}

export default function NadocastView() {
  const manifestQ = trpc.weather.nadocastLatest.useQuery(undefined, {
    refetchInterval: 30 * 60_000,
    retry: 1,
  });
  const manifest = manifestQ.data ?? null;

  const [field, setField] = useState('tornado');
  const [model, setModel] = useState('2022_models');
  const [runIdx, setRunIdx] = useState(0); // 0 = latest published run
  const [winIdx, setWinIdx] = useState(0);
  const [imgState, setImgState] = useState<'loading' | 'ok' | 'missing' | 'down'>('loading');
  const [attempt, setAttempt] = useState(0);

  const runs = manifest?.ok === true ? manifest.runs : [];
  const selRun = runs[Math.min(runIdx, Math.max(0, runs.length - 1))];
  const win = selRun?.windows[Math.min(winIdx, Math.max(0, selRun.windows.length - 1))];

  const imgUrl = useMemo(() => {
    if (!manifest || manifest.ok !== true || !selRun || !win) return null;
    const q = new URLSearchParams({
      date: manifest.date,
      run: selRun.run,
      model,
      field,
      win,
    });
    return `/api/nadocast/img?${q.toString()}`;
  }, [manifest, selRun, model, field, win]);

  useEffect(() => {
    if (imgUrl) setImgState('loading');
  }, [imgUrl, attempt]);

  const runLabel =
    manifest?.ok === true && selRun
      ? `${runChipLabel(selRun.run)} run · ${formatRunDate(manifest.date)}`
      : null;

  const jumpToLatest = () => {
    setRunIdx(0);
    setWinIdx(0);
    setAttempt((a) => a + 1);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-ground-0" data-testid="nadocast-view">
      {/* --------------------------------------------------------- toolbar */}
      <div className="shrink-0 border-b border-line bg-ground-1 px-3 py-2 md:px-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex flex-col">
            <span className="label-caps text-ink-1">Nadocast</span>
            <span className="font-mono text-[10.5px] tracking-wide text-ink-3">
              {runLabel ?? (manifestQ.isLoading ? 'Finding latest run…' : 'ML severe-weather probabilities')}
            </span>
          </div>

          <ChipGroup label="Field">
            {FIELD_LABELS.map((f) => (
              <Chip key={f.id} selected={field === f.id} onClick={() => setField(f.id)}>
                {f.label.toUpperCase()}
              </Chip>
            ))}
          </ChipGroup>

          {selRun && selRun.windows.length > 0 && (
            <ChipGroup label="Window">
              {selRun.windows.map((w, i) => (
                <Chip key={w} selected={winIdx === i} onClick={() => setWinIdx(i)}>
                  {windowLabel(w, i).toUpperCase()}
                </Chip>
              ))}
            </ChipGroup>
          )}

          <ChipGroup label="Model">
            {MODEL_LABELS.map((m) => (
              <Chip key={m.id} selected={model === m.id} onClick={() => setModel(m.id)}>
                {m.label.toUpperCase()}
              </Chip>
            ))}
          </ChipGroup>

          {runs.length > 1 && (
            <ChipGroup label="Run">
              {runs.map((r, i) => (
                <Chip
                  key={r.run}
                  selected={runIdx === i}
                  title={i === 0 ? 'Latest published run' : `Earlier ${runChipLabel(r.run)} run`}
                  onClick={() => {
                    setRunIdx(i);
                    setWinIdx(0);
                  }}
                >
                  {runChipLabel(r.run)}
                  {i === 0 ? ' · LATEST' : ''}
                </Chip>
              ))}
            </ChipGroup>
          )}
        </div>
      </div>

      {/* ----------------------------------------------------------- stage */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {manifestQ.isLoading && (
          <div className="flex h-full items-center justify-center gap-2 text-ink-3">
            <Spinner className="size-4" />
            <span className="font-mono text-[11.5px]">Discovering the latest NADOCAST run…</span>
          </div>
        )}

        {!manifestQ.isLoading && (manifestQ.isError || manifest == null) && (
          <div className="flex h-full items-center justify-center p-4">
            <div className="max-w-md rounded-panel border border-line bg-ground-2 p-4">
              <p className="font-mono text-[12px] leading-[1.55] text-ink-2">
                NADOCAST is unavailable right now — the data.nadocast.com archive could not be
                reached (it is an HTTP-only community host).
              </p>
              <button
                type="button"
                onClick={() => void manifestQ.refetch()}
                className="mt-3 flex cursor-pointer items-center gap-1.5 rounded-chip border border-line px-3 py-1.5 font-mono text-[11px] text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
              >
                <RefreshCw className="size-3.5" />
                RETRY
              </button>
            </div>
          </div>
        )}

        {manifest?.ok === true && imgUrl && (
          <>
            {imgState === 'loading' && (
              <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 text-ink-3">
                <Spinner className="size-4" />
                <span className="font-mono text-[11.5px]">Loading product…</span>
              </div>
            )}
            {(imgState === 'missing' || imgState === 'down') && (
              <div className="absolute inset-0 z-10 flex items-center justify-center p-4">
                <div className="max-w-md rounded-panel border border-line bg-ground-2 p-4">
                  <p className="font-mono text-[12px] leading-[1.55] text-ink-2">
                    {imgState === 'missing'
                      ? 'This field is not published for the selected run/window — try the other model version or window.'
                      : 'The NADOCAST archive could not be reached.'}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAttempt((a) => a + 1)}
                      className="flex cursor-pointer items-center gap-1.5 rounded-chip border border-line px-3 py-1.5 font-mono text-[11px] text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
                    >
                      <RefreshCw className="size-3.5" />
                      RETRY
                    </button>
                    {imgState === 'missing' && runIdx !== 0 && (
                      <button
                        type="button"
                        onClick={jumpToLatest}
                        className="flex cursor-pointer items-center gap-1.5 rounded-chip border border-amber/40 bg-amber-dim px-3 py-1.5 font-mono text-[11px] text-amber transition-colors hover:border-amber"
                      >
                        LATEST PUBLISHED RUN
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            <div className="flex h-full items-center justify-center p-2 md:p-3">
              <img
                key={`${imgUrl}#${attempt}`}
                src={imgUrl}
                alt={`NADOCAST ${field} ${win ?? ''}`}
                className={cn(
                  'max-h-full max-w-full object-contain',
                  imgState === 'ok' ? '' : 'invisible',
                )}
                onLoad={() => setImgState('ok')}
                onError={(e) => {
                  // Distinguish honest states via a HEAD probe: 404 = not
                  // published for this run; anything else = archive down.
                  fetch(imgUrl, { method: 'HEAD' })
                    .then((r) => setImgState(r.status === 404 ? 'missing' : 'down'))
                    .catch(() => setImgState('down'));
                  void e;
                }}
              />
            </div>
          </>
        )}
      </div>

      {/* ---------------------------------------------------------- footer */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-ground-1 px-3 py-1.5 md:px-4">
        <p className="font-mono text-[10px] leading-[1.4] text-ink-3">
          NADOCAST (MIT) by Brian Hempel, University of Kentucky — cloud-calibrated ML guidance.
          Experimental research product, not official NWS guidance; plots are CONUS-wide, not
          map-referenced.
        </p>
        <div className="flex shrink-0 items-center gap-3">
          <a
            href="https://tornado.ky.edu"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[10.5px] tracking-wide text-ink-3 transition-colors hover:text-amber"
          >
            <ExternalLink className="size-3" />
            TORNADO.KY.EDU
          </a>
          <a
            href="https://github.com/brianhempel/nadocast"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[10.5px] tracking-wide text-ink-3 transition-colors hover:text-amber"
          >
            <ExternalLink className="size-3" />
            SOURCE
          </a>
        </div>
      </div>
    </div>
  );
}
