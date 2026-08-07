import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import FreshnessChip from '@/components/FreshnessChip';
import {
  CHAPTER_TITLES,
  getExplainHook,
  resolveAlertHook,
  alertEventFromContextLabel,
  isMapProductHook,
  chapterUrl,
} from '@/data/teaching-hooks';
import type { ExplainHook } from '@/data/teaching-hooks';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatUtcTime } from '@/lib/format';
import { cn } from '@/lib/utils';

// ExplainDrawer (design.md §7.4) — right drawer ≥1024px / bottom sheet mobile.
// Non-map contexts: depth tabs Plain | Applied | Technical (persist per
// session), "From the textbook" card, amber "Open Chapter →" footer.
// Map-product contexts (alert./outlook./radar./probsevere./meso./watch./
// sounding./lsr. hook ids, v10.4): technical depth only, no tabs, no textbook
// promo — the Live map stays independent of coursework. Alert explains
// resolve from the alert's ACTUAL event string, never a caller-computed id.

export interface ExplainRequest {
  /** Registry id, e.g. 'alert.Tornado Warning', 'outlook.cat'. */
  hookId: string;
  /** Context header label, e.g. "TORNADO WARNING · NWS Norman". */
  contextLabel?: string;
  issuedAt?: string | null;
  expiresAt?: string | null;
  /** Source label for the header FreshnessChip. */
  sourceLabel?: string;
  lastOk?: string | null;
  cadenceSec?: number;
  /** NWS alert full text (warning selections) — rendered in a scrollable
   * mono block above the depth tabs (spec A5). */
  alertText?: { description?: string; instruction?: string } | null;
  /** The alert's actual NWS event string (e.g. "Flash Flood Warning"). When
   * present this ALWAYS drives hook resolution for alert.* requests — the
   * drawer's copy can never describe a different event than the alert on the
   * map (v10.4 event-mismatch fix). */
  alertEvent?: string;
  /** Optional alert properties used by the generic fallback hook. */
  alertSeverity?: string | null;
  alertAreaDesc?: string | null;
}

/**
 * Resolve the hook for a request. Alert requests resolve from the alert's
 * ACTUAL event string (explicit alertEvent → parsed from the context label →
 * hook-id suffix), never trusting a caller-computed hook id that can silently
 * fall back to another event's copy.
 */
function resolveHook(req: ExplainRequest): ExplainHook | undefined {
  if (req.hookId.startsWith('alert.')) {
    const event =
      req.alertEvent ?? alertEventFromContextLabel(req.contextLabel) ?? req.hookId.slice('alert.'.length);
    return resolveAlertHook(event, {
      severity: req.alertSeverity ?? null,
      areaDesc: req.alertAreaDesc ?? null,
      description: req.alertText?.description ?? null,
      expires: req.expiresAt ?? null,
    });
  }
  return getExplainHook(req.hookId);
}

interface ExplainContextValue {
  openExplain: (req: ExplainRequest) => void;
  closeExplain: () => void;
}

const ExplainContext = createContext<ExplainContextValue | null>(null);

export function useExplain(): ExplainContextValue {
  const ctx = useContext(ExplainContext);
  if (!ctx) throw new Error('useExplain must be used inside <ExplainProvider>');
  return ctx;
}

type DepthKey = 'plain' | 'applied' | 'technical';
const DEPTH_KEY = 'updraft:explain-depth';
const DEPTHS: Array<{ key: DepthKey; label: string }> = [
  { key: 'plain', label: 'Plain' },
  { key: 'applied', label: 'Applied' },
  { key: 'technical', label: 'Technical' },
];

function readDepth(): DepthKey {
  try {
    const v = sessionStorage.getItem(DEPTH_KEY);
    return v === 'applied' || v === 'technical' ? v : 'plain';
  } catch {
    return 'plain';
  }
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function DepthBody({ hook, depth }: { hook: ExplainHook; depth: DepthKey }) {
  if (depth === 'plain') {
    return <p className="font-serif text-[17px] leading-[1.6] text-ink-1">{hook.depths.plain}</p>;
  }
  if (depth === 'applied') {
    return (
      <ul className="space-y-2.5">
        {sentences(hook.depths.applied).map((s, i) => (
          <li key={i} className="flex gap-2.5 text-[15px] leading-[1.5] text-ink-1">
            <span className="mt-[9px] size-1 shrink-0 rounded-full bg-amber" aria-hidden />
            <span>{s}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="space-y-2.5">
      <p className="rounded-chip border border-line bg-ground-2 p-3 font-mono text-[12.5px] leading-[1.6] text-ink-2">
        {hook.depths.technical}
      </p>
      {/* Threshold table (spec A4): mono range → meaning rows */}
      {hook.thresholds && hook.thresholds.length > 0 && (
        <div className="rounded-chip border border-line bg-ground-2 px-3 py-1.5">
          {hook.thresholds.map((t) => (
            <div
              key={t.label}
              className="flex items-baseline gap-3 border-b border-line py-1.5 font-mono text-[12px] last:border-b-0"
            >
              <span className="shrink-0 text-amber tabular-nums">{t.label}</span>
              <span className="min-w-0 text-ink-2">{t.meaning}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DrawerBody({ req, hook, mapProduct }: { req: ExplainRequest; hook: ExplainHook; mapProduct: boolean }) {
  const [depth, setDepth] = useState<DepthKey>(readDepth);
  const [helpful, setHelpful] = useState<boolean | null>(null);
  // Map-product explains are technical-only (v10.4): no reading-level tabs,
  // no "From the textbook" promo — coursework cross-links live on Learn pages.
  const effectiveDepth: DepthKey = mapProduct ? 'technical' : depth;

  const pickDepth = (d: DepthKey) => {
    setDepth(d);
    try {
      sessionStorage.setItem(DEPTH_KEY, d);
    } catch {
      /* ignore */
    }
  };

  const thumb = `/img/thumb-ch${String(hook.chapter).padStart(2, '0')}.jpg`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        {/* 1. Context header */}
        <div className="space-y-2">
          {req.contextLabel && <p className="label-caps text-amber">{req.contextLabel}</p>}
          {(req.issuedAt || req.expiresAt) && (
            <p className="font-mono text-[12px] text-ink-3">
              {req.issuedAt && <>ISSUED {formatUtcTime(req.issuedAt)}</>}
              {req.issuedAt && req.expiresAt && ' · '}
              {req.expiresAt && <>EXPIRES {formatUtcTime(req.expiresAt)}</>}
            </p>
          )}
          {req.sourceLabel && (
            <FreshnessChip
              source={req.sourceLabel}
              lastOk={req.lastOk ?? req.issuedAt ?? null}
              cadenceSec={req.cadenceSec ?? 300}
            />
          )}
        </div>

        {/* 1b. Full NWS alert text (spec A5) — scrollable, mono */}
        {req.alertText?.description && (
          <div>
            <p className="label-caps mb-1.5 text-ink-3">Alert text</p>
            <div className="max-h-48 overflow-y-auto rounded-chip border border-line bg-ground-2 p-3 font-mono text-[12px] leading-[1.55] whitespace-pre-wrap text-ink-2">
              {req.alertText.description}
              {req.alertText.instruction && (
                <>
                  {'\n\n'}
                  <span className="text-amber">PRECAUTIONARY/PREPAREDNESS ACTIONS:</span>
                  {'\n'}
                  {req.alertText.instruction}
                </>
              )}
            </div>
          </div>
        )}

        {/* 2. Reading-depth tabs — non-map contexts only */}
        {!mapProduct && (
          <div className="inline-flex rounded-chip border border-line bg-ground-2 p-0.5" role="tablist" aria-label="Reading depth">
            {DEPTHS.map((d) => (
              <button
                key={d.key}
                role="tab"
                aria-selected={depth === d.key}
                onClick={() => pickDepth(d.key)}
                className={cn(
                  'cursor-pointer rounded-[5px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-150',
                  depth === d.key ? 'bg-amber-dim text-amber' : 'text-ink-3 hover:text-ink-2',
                )}
              >
                {d.label}
              </button>
            ))}
          </div>
        )}

        {/* 3. Body */}
        <DepthBody hook={hook} depth={effectiveDepth} />

        {/* 4. From the textbook — Learn cross-promo, non-map contexts only */}
        {!mapProduct && (
          <div className="rounded-panel border border-line bg-ground-2 p-3">
            <p className="label-caps mb-2.5 text-ink-3">From the textbook</p>
            <div className="flex gap-3">
              <img
                src={thumb}
                alt={`Chapter ${hook.chapter} thumbnail`}
                className="h-16 w-28 shrink-0 rounded-chip border border-line object-cover"
                loading="lazy"
              />
              <div className="min-w-0">
                <p className="text-[13px]">
                  <span className="label-caps text-amber">CH {hook.chapter}</span>{' '}
                  <span className="font-serif font-semibold text-ink-1">{hook.chapterTitle}</span>
                </p>
                <p className="mt-1 text-[13px] leading-snug text-ink-2 italic">“{hook.pullQuote}”</p>
              </div>
            </div>
            {/* Secondary safety link (spec A5): warnings/watches also route to
             * the safety chapter ("When It Hits"). */}
            {hook.safetyChapter != null && CHAPTER_TITLES[hook.safetyChapter] && (
              <a
                href={chapterUrl({ chapter: hook.safetyChapter })}
                className="mt-2.5 inline-flex items-center gap-1 text-[13px] font-medium text-amber transition-colors duration-150 hover:text-amber-hover"
              >
                Safety: {CHAPTER_TITLES[hook.safetyChapter]} →
              </a>
            )}
          </div>
        )}
      </div>

      {/* 5. Footer */}
      <div className="flex items-center gap-3 border-t border-line px-5 py-4">
        {!mapProduct && (
          <a
            href={chapterUrl(hook)}
            className="inline-flex h-9 cursor-pointer items-center rounded-chip bg-amber px-4 text-[14px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
          >
            Open Chapter →
          </a>
        )}
        <div className="ml-auto flex items-center gap-2 text-[12px] text-ink-3">
          <span>Was this helpful?</span>
          <button
            type="button"
            aria-pressed={helpful === true}
            onClick={() => setHelpful(true)}
            className={cn('cursor-pointer rounded-chip border border-line px-2 py-1 transition-colors', helpful === true ? 'border-amber text-amber' : 'hover:text-ink-2')}
          >
            Yes
          </button>
          <button
            type="button"
            aria-pressed={helpful === false}
            onClick={() => setHelpful(false)}
            className={cn('cursor-pointer rounded-chip border border-line px-2 py-1 transition-colors', helpful === false ? 'border-amber text-amber' : 'hover:text-ink-2')}
          >
            No
          </button>
        </div>
      </div>
    </div>
  );
}

export function ExplainProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<ExplainRequest | null>(null);
  const isMobile = useIsMobile();

  const openExplain = useCallback((r: ExplainRequest) => setReq(r), []);
  const closeExplain = useCallback(() => setReq(null), []);
  const value = useMemo(() => ({ openExplain, closeExplain }), [openExplain, closeExplain]);

  const hook = req ? resolveHook(req) : undefined;
  const mapProduct = req ? isMapProductHook(req.hookId) : false;
  const title = hook?.matchLabel ?? 'Explain';

  return (
    <ExplainContext.Provider value={value}>
      {children}
      {isMobile ? (
        <Drawer open={!!req} onOpenChange={(o) => !o && closeExplain()}>
          <DrawerContent className="max-h-[85vh] border-line bg-ground-2">
            <DrawerHeader className="border-b border-line px-5 pb-3 text-left">
              <DrawerTitle className="font-serif text-[20px] font-semibold text-ink-1">
                {title}
                {hook?.units && (
                  <span className="ml-2 align-middle font-mono text-[13px] font-normal text-ink-3">
                    {hook.units}
                  </span>
                )}
              </DrawerTitle>
            </DrawerHeader>
            {req && hook ? (
              <DrawerBody req={req} hook={hook} mapProduct={mapProduct} />
            ) : (
              req && <p className="p-5 text-[14px] text-ink-2">No explanation is registered for this object yet.</p>
            )}
          </DrawerContent>
        </Drawer>
      ) : (
        <Sheet open={!!req} onOpenChange={(o) => !o && closeExplain()}>
          <SheetContent
            side="right"
            className="flex w-[400px] flex-col gap-0 border-line bg-ground-2 p-0 shadow-drawer sm:max-w-[400px]"
          >
            <SheetHeader className="border-b border-line px-5 py-4 text-left">
              <SheetTitle className="font-serif text-[20px] font-semibold text-ink-1">
                {title}
                {hook?.units && (
                  <span className="ml-2 align-middle font-mono text-[13px] font-normal text-ink-3">
                    {hook.units}
                  </span>
                )}
              </SheetTitle>
            </SheetHeader>
            {req && hook ? (
              <DrawerBody req={req} hook={hook} mapProduct={mapProduct} />
            ) : (
              req && <p className="p-5 text-[14px] text-ink-2">No explanation is registered for this object yet.</p>
            )}
          </SheetContent>
        </Sheet>
      )}
    </ExplainContext.Provider>
  );
}

export default ExplainProvider;
