// ProductViewer (v14 Wave 7) — the modal the ⓘ button opens: the ACTUAL
// product, exactly as issued. Per the user's direction this shows the real
// SPC/NWS page content — official graphic + full raw text in mono — never a
// paraphrase and never a generic explainer.
//
//   warnings/SPS via NWS: text is already inline (CAP description+instruction)
//   MCD / watch / outlook / IEM SPS: fetched direct from the CORS-open
//     official source (lib/product-text.ts) with honest loading/error states
//   outlooks: per-issue graphic PNG resolved from the page (Valid-line/img)

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { formatLocalShort, type AlertCardModel } from '@/lib/alert-cards';
import { fetchProductText, type ProductTextResult } from '@/lib/product-text';
import { formatRemaining } from './AlertCardStack';

export interface ProductViewerProps {
  /** The card whose product is shown; null = closed. */
  card: AlertCardModel | null;
  onClose: () => void;
}

export default function ProductViewer({ card, onClose }: ProductViewerProps) {
  const viewer = card?.viewer;
  const [result, setResult] = useState<ProductTextResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(() => {
    if (!viewer || viewer.type !== 'fetch') return;
    setResult(null);
    fetchProductText(viewer)
      .then(setResult)
      .catch(() => setResult({ status: 'error', error: 'Fetch failed.' }));
  }, [viewer]);

  useEffect(() => {
    setResult(null);
    load();
  }, [load, attempt]);

  const inline = viewer?.type === 'inline' ? viewer : null;
  const graphicUrl =
    inline?.graphicUrl ?? (result?.status === 'ok' ? result.graphicUrl : undefined) ??
    (viewer?.type === 'fetch' ? viewer.graphicUrl : undefined);
  const sourceUrl = viewer?.sourceUrl;
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => setImgFailed(false), [graphicUrl]);

  const expiry =
    card?.expiresAtMs != null
      ? `Expires: ${formatLocalShort(card.expiresAtMs)} ${formatRemaining(card.expiresAtMs - Date.now())}`
      : null;

  return (
    <Dialog open={card != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[88vh] w-[min(760px,calc(100vw-1.5rem))] max-w-none flex-col gap-0 overflow-hidden rounded-panel border-line bg-ground-1 p-0 text-ink-1 sm:max-w-none">
        <DialogHeader className="border-b border-line px-4 py-3">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="min-w-0">
              <DialogTitle className="text-[15px] leading-[1.3] font-semibold" style={{ color: card?.color }}>
                {viewer?.title ?? card?.title}
              </DialogTitle>
              {expiry && <p className="mt-1 font-mono text-[11px] text-ink-3 tabular-nums">{expiry}</p>}
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {/* official graphic (SPC/IEM) — hidden honestly if it 404s */}
          {graphicUrl && !imgFailed && (
            <div className="mb-3 overflow-hidden rounded-chip border border-line bg-ground-2">
              <img
                src={graphicUrl}
                alt={`${viewer?.title ?? 'Product'} graphic`}
                className="mx-auto block max-h-[320px] w-auto max-w-full"
                loading="lazy"
                onError={() => setImgFailed(true)}
              />
            </div>
          )}

          {/* inline text (NWS warnings): precautionary actions highlighted */}
          {inline && (
            <>
              {inline.instruction && (
                <div className="mb-3 rounded-chip border border-amber/40 bg-amber-dim p-3">
                  <p className="label-caps mb-1 text-amber">Precautionary actions</p>
                  <p className="font-mono text-[12px] leading-[1.55] whitespace-pre-wrap text-ink-1">
                    {inline.instruction}
                  </p>
                </div>
              )}
              <pre className="font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap text-ink-2">
                {inline.text}
              </pre>
            </>
          )}

          {/* fetched text (MCD / watch / outlook / IEM SPS) */}
          {!inline && result == null && (
            <div className="flex items-center justify-center gap-2 py-10 text-ink-3">
              <Spinner className="size-4" />
              <span className="font-mono text-[11.5px]">Loading official product text…</span>
            </div>
          )}
          {!inline && result?.status === 'error' && (
            <div className="rounded-chip border border-line bg-ground-2 p-3">
              <p className="font-mono text-[12px] leading-[1.55] text-ink-2">
                Could not load the product text: {result.error}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAttempt((a) => a + 1)}
                  className="flex items-center gap-1.5 rounded-chip border border-line px-2.5 py-1 font-mono text-[10.5px] text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
                >
                  <RefreshCw className="size-3.5" />
                  RETRY
                </button>
                {sourceUrl && (
                  <a
                    href={sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 rounded-chip border border-line px-2.5 py-1 font-mono text-[10.5px] text-ink-2 transition-colors hover:border-amber/40 hover:text-amber"
                  >
                    <ExternalLink className="size-3.5" />
                    OPEN SOURCE PAGE
                  </a>
                )}
              </div>
            </div>
          )}
          {!inline && result?.status === 'ok' && (
            <pre className="font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap text-ink-2">
              {result.text}
            </pre>
          )}
        </div>

        {sourceUrl && (
          <div className="border-t border-line px-4 py-2">
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-wide text-ink-3 transition-colors hover:text-amber"
            >
              <ExternalLink className="size-3" />
              VIEW ORIGINAL
            </a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
