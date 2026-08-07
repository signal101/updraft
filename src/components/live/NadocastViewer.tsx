// NadocastViewer (v14 Wave 7) — the NADOCAST product viewer the user asked
// for. NADOCAST (brianhempel/nadocast, MIT) publishes cloud-calibrated ML
// CONUS probabilities (tornado / sig tornado / hail / sig hail / wind /
// sig wind) as non-georeferenced CONUS plots → a viewer panel, never a map
// overlay. Upstream is HTTP-only with no CORS, so images come through our
// /api/nadocast/img proxy; the latest run is discovered server-side from the
// data.nadocast.com listing. Honest states throughout: unavailable archive,
// field not published for this run, retryable network failure.

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { trpc } from '@/providers/trpc';
import { cn } from '@/lib/utils';

export interface NadocastViewerProps {
  open: boolean;
  onClose: () => void;
}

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

export default function NadocastViewer({ open, onClose }: NadocastViewerProps) {
  const manifestQ = trpc.weather.nadocastLatest.useQuery(undefined, {
    enabled: open,
    refetchInterval: 30 * 60_000,
    retry: 1,
  });
  const manifest = manifestQ.data ?? null;

  const [field, setField] = useState('tornado');
  const [model, setModel] = useState('2022_models');
  const [winIdx, setWinIdx] = useState(0);
  const [imgState, setImgState] = useState<'loading' | 'ok' | 'missing' | 'down'>('loading');
  const [attempt, setAttempt] = useState(0);

  const win = manifest?.ok === true ? manifest.windows[Math.min(winIdx, manifest.windows.length - 1)] : undefined;

  const imgUrl = useMemo(() => {
    if (!manifest || manifest.ok !== true || !win) return null;
    const q = new URLSearchParams({
      date: manifest.date,
      run: manifest.run,
      model,
      field,
      win,
    });
    return `/api/nadocast/img?${q.toString()}`;
  }, [manifest, model, field, win]);

  useEffect(() => {
    if (imgUrl) setImgState('loading');
  }, [imgUrl, attempt]);

  const runLabel =
    manifest?.ok === true
      ? `${manifest.run.replace('t', '').replace('z', '')}Z run · ${formatRunDate(manifest.date)}`
      : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[88vh] w-[min(860px,calc(100vw-1.5rem))] max-w-none flex-col gap-0 overflow-hidden rounded-panel border-line bg-ground-1 p-0 text-ink-1 sm:max-w-none">
        <DialogHeader className="border-b border-line px-4 py-3">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold text-amber">NADOCAST</DialogTitle>
              <p className="mt-0.5 font-mono text-[10.5px] tracking-wide text-ink-3">
                {runLabel ?? (manifestQ.isLoading ? 'Finding latest run…' : 'ML severe-weather probabilities')}
              </p>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {/* selectors */}
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Field">
              {FIELD_LABELS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={field === f.id}
                  onClick={() => setField(f.id)}
                  className={cn(
                    'rounded-chip border px-2.5 py-1 font-mono text-[10.5px] tracking-wide transition-colors',
                    field === f.id
                      ? 'border-amber/50 bg-amber-dim text-amber'
                      : 'border-line text-ink-3 hover:text-ink-1',
                  )}
                >
                  {f.label.toUpperCase()}
                </button>
              ))}
            </div>
            {manifest?.ok === true && manifest.windows.length > 1 && (
              <div className="flex items-center gap-1" role="tablist" aria-label="Forecast window">
                {manifest.windows.map((w, i) => (
                  <button
                    key={w}
                    type="button"
                    role="tab"
                    aria-selected={winIdx === i}
                    onClick={() => setWinIdx(i)}
                    className={cn(
                      'rounded-chip border px-2.5 py-1 font-mono text-[10.5px] tracking-wide transition-colors',
                      winIdx === i
                        ? 'border-amber/50 bg-amber-dim text-amber'
                        : 'border-line text-ink-3 hover:text-ink-1',
                    )}
                  >
                    {windowLabel(w, i).toUpperCase()}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1" role="tablist" aria-label="Model version">
              {MODEL_LABELS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={model === m.id}
                  onClick={() => setModel(m.id)}
                  className={cn(
                    'rounded-chip border px-2.5 py-1 font-mono text-[10.5px] tracking-wide transition-colors',
                    model === m.id
                      ? 'border-amber/50 bg-amber-dim text-amber'
                      : 'border-line text-ink-3 hover:text-ink-1',
                  )}
                >
                  {m.label.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {/* body states */}
          {manifestQ.isLoading && (
            <div className="flex items-center justify-center gap-2 py-16 text-ink-3">
              <Spinner className="size-4" />
              <span className="font-mono text-[11.5px]">Discovering the latest NADOCAST run…</span>
            </div>
          )}
          {!manifestQ.isLoading && (manifestQ.isError || manifest == null) && (
            <div className="rounded-chip border border-line bg-ground-2 p-3">
              <p className="font-mono text-[12px] leading-[1.55] text-ink-2">
                NADOCAST is unavailable right now — the data.nadocast.com archive could not be reached
                (it is an HTTP-only community host).
              </p>
              <button
                type="button"
                onClick={() => void manifestQ.refetch()}
                className="mt-2.5 flex items-center gap-1.5 rounded-chip border border-line px-2.5 py-1 font-mono text-[10.5px] text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
              >
                <RefreshCw className="size-3.5" />
                RETRY
              </button>
            </div>
          )}
          {manifest?.ok === true && imgUrl && (
            <div className="overflow-hidden rounded-chip border border-line bg-ground-2">
              {imgState === 'loading' && (
                <div className="flex items-center justify-center gap-2 py-16 text-ink-3">
                  <Spinner className="size-4" />
                  <span className="font-mono text-[11.5px]">Loading product…</span>
                </div>
              )}
              {(imgState === 'missing' || imgState === 'down') && (
                <div className="p-4">
                  <p className="font-mono text-[12px] leading-[1.55] text-ink-2">
                    {imgState === 'missing'
                      ? 'This field is not published for the selected run/window — try the other model version or window.'
                      : 'The NADOCAST archive could not be reached.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setAttempt((a) => a + 1)}
                    className="mt-2.5 flex items-center gap-1.5 rounded-chip border border-line px-2.5 py-1 font-mono text-[10.5px] text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
                  >
                    <RefreshCw className="size-3.5" />
                    RETRY
                  </button>
                </div>
              )}
              <img
                key={`${imgUrl}#${attempt}`}
                src={imgUrl}
                alt={`NADOCAST ${field} ${win ?? ''}`}
                className={cn('mx-auto block w-full max-w-full', imgState === 'ok' ? '' : 'hidden')}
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
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2">
          <p className="font-mono text-[10px] leading-[1.4] text-ink-3">
            NADOCAST (MIT) by Brian Hempel — cloud-calibrated ML guidance. Not an official NWS product;
            plots are CONUS-wide, not map-referenced.
          </p>
          <a
            href="https://github.com/brianhempel/nadocast"
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tracking-wide text-ink-3 transition-colors hover:text-amber"
          >
            <ExternalLink className="size-3" />
            SOURCE
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
