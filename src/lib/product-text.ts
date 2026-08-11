// Product text fetcher (v14 Wave 7) — pulls the REAL, full product text the
// user asked for ("view the specific exact text of each warning, mesoscale
// discussion, watch… pull up the actual spc page"). Research verified
// 2026-08-07: spc.noaa.gov product pages and the IEM JSON/text APIs all send
// Access-Control-Allow-Origin:* — the browser fetches the official pages
// directly and we extract the <pre> body client-side. If the direct fetch
// fails for ANY reason (DNS/IPv6 split, filtering, transient upstream), the
// same-origin fallback /api/product-text repeats the fetch server-side with
// identical extraction rules — the text still appears.
//
//   MCD:    https://www.spc.noaa.gov/products/md/md{NNNN}.html   (<pre> body)
//   Watch:  https://www.spc.noaa.gov/products/watch/ww{NNNN}.html(<pre> body)
//   Outlook:https://www.spc.noaa.gov/products/outlook/day{N}otlk.html
//   SPS:    IEM nwstext API (text/plain, no HTML at all)
//
// Honest degradation: if BOTH paths fail the viewer shows an explicit error
// (with the source URL to open externally) — never a fake or stale text
// presented as current.

import type { ProductViewerSpec } from './alert-cards';

export interface ProductTextResult {
  status: 'ok' | 'error';
  /** Full raw product text (mono-rendered in the viewer). */
  text?: string;
  /** Per-issue graphic resolved from the page (outlooks) — see below. */
  graphicUrl?: string;
  /** Human-readable failure for the honest error state. */
  error?: string;
}

const FETCH_TIMEOUT_MS = 12_000;

// Session cache: url → in-flight/resolved result. Products are immutable once
// issued, so caching for the session is safe and makes card flips instant.
const cache = new Map<string, Promise<ProductTextResult>>();

/** Test hook. */
export function clearProductTextCache(): void {
  cache.clear();
}

// ------------------------------------------------------------------ parsing

/** Minimal HTML entity decode for <pre> bodies (SPC escapes & < > "). */
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&'); // last — order matters
}

/** Extract the product body from an SPC-style page: the LONGEST <pre> block
 * (navigation/boilerplate blocks are always shorter than the product). */
export function extractPreText(html: string): string | null {
  const blocks = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)].map((m) => m[1]);
  if (blocks.length === 0) return null;
  const longest = blocks.reduce((a, b) => (b.length > a.length ? b : a));
  const text = decodeEntities(longest)
    // strip any tags that snuck inside the pre (rare, but SPC adds anchors)
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/^\s+/, '')
    .replace(/\s+$/, '');
  return text.length > 0 ? text : null;
}

/** Resolve the CURRENT issue's outlook graphic. SPC outlook graphics switched
 * GIF→PNG on 2026-03-03 and are named by issuance time
 * (day1otlk_1630.png), which does NOT always equal the Valid-line start
 * (the 0600Z day-1 issue is "Valid DD1200Z"). Order of truth:
 *   1. the <img> the page itself embeds (always the current issue);
 *   2. the Valid-line HHMM (right for 1300/1630/2000/0100 issues);
 *   3. give up — the viewer just shows text. */
export function resolveOutlookGraphicUrl(html: string, day: 1 | 2 | 3): string | undefined {
  const img = new RegExp(`(day${day}otlk_(\\d{4})\\.png)`, 'i').exec(html);
  if (img) return `https://www.spc.noaa.gov/products/outlook/${img[1]}`;
  const valid = /Valid\s+\d{2}(\d{4})Z/i.exec(html);
  if (valid) return `https://www.spc.noaa.gov/products/outlook/day${day}otlk_${valid[1]}.png`;
  return undefined;
}

/** Which outlook day a URL serves (null for non-outlook products). */
function outlookDayOf(url: string): 1 | 2 | 3 | null {
  const m = /day([123])otlk/i.exec(url);
  return m ? (Number(m[1]) as 1 | 2 | 3) : null;
}

// ------------------------------------------------------------------ fetch

/** Same-origin server fallback: identical fetch+extraction run server-side
 * for browsers that cannot reach the source directly. */
async function fetchViaProxy(
  spec: Extract<ProductViewerSpec, { type: 'fetch' }>,
): Promise<ProductTextResult> {
  let res: Response;
  try {
    res = await fetch(`/api/product-text?url=${encodeURIComponent(spec.url)}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS + 3_000),
    });
  } catch (err) {
    return {
      status: 'error',
      error: `Could not reach the product source or its fallback (${err instanceof Error ? err.message : 'network error'}).`,
    };
  }
  // Named alias: `as typeof payload` would capture the flow-narrowed `null`
  // at the assignment point and poison every later property access.
  type ProxyPayload = { status?: string; text?: string; graphicUrl?: string; error?: string };
  let payload: ProxyPayload | null = null;
  try {
    payload = (await res.json()) as ProxyPayload;
  } catch {
    payload = null;
  }
  if (!res.ok || !payload || payload.status !== 'ok' || typeof payload.text !== 'string') {
    return {
      status: 'error',
      error: payload?.error ?? `Product fallback responded HTTP ${res.status}.`,
    };
  }
  return {
    status: 'ok',
    text: payload.text,
    graphicUrl: spec.graphicUrl ?? payload.graphicUrl,
  };
}

async function doFetch(spec: Extract<ProductViewerSpec, { type: 'fetch' }>): Promise<ProductTextResult> {
  let res: Response | null = null;
  let directError: string | null = null;
  try {
    res = await fetch(spec.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (err) {
    directError = `Could not reach the product source (${err instanceof Error ? err.message : 'network error'}).`;
  }
  if (res && !res.ok) {
    directError = `Product source responded HTTP ${res.status}.`;
    res = null;
  }
  if (res) {
    const body = await res.text();
    const contentType = res.headers.get('content-type') ?? '';
    // IEM nwstext is text/plain — the body IS the product. HTML pages need
    // <pre> extraction.
    const isPlain = contentType.includes('text/plain') || !/<[a-z!]/i.test(body.slice(0, 256));
    const text = isPlain ? body.replace(/\r\n/g, '\n').trim() : extractPreText(body);
    if (text) {
      const day = outlookDayOf(spec.url);
      return {
        status: 'ok',
        text,
        graphicUrl: spec.graphicUrl ?? (day && !isPlain ? resolveOutlookGraphicUrl(body, day) : undefined),
      };
    }
    directError = 'The product page loaded but no text body could be extracted.';
  }
  // Direct path failed — same-origin server fallback (identical rules).
  const viaProxy = await fetchViaProxy(spec);
  if (viaProxy.status === 'ok') return viaProxy;
  return { status: 'error', error: `${directError} Fallback: ${viaProxy.error}` };
}

/** Fetch the full product text for a viewer spec (session-cached, inflight
 * deduped — flipping between stacked cards never refetches). */
export function fetchProductText(spec: Extract<ProductViewerSpec, { type: 'fetch' }>): Promise<ProductTextResult> {
  const key = spec.url;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = doFetch(spec).catch((err): ProductTextResult => {
    return { status: 'error', error: err instanceof Error ? err.message : 'Fetch failed.' };
  });
  cache.set(key, p);
  // Never cache failures (HTTP or network) — the next open retries live.
  void p.then((r) => {
    if (r.status === 'error') cache.delete(key);
  });
  return p;
}
