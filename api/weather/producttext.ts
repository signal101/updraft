// Server-side product-text fallback (v14 Wave 7). The viewer fetches SPC/IEM
// product pages DIRECTLY from the browser (both send ACAO:* — verified
// 2026-08-07), but a browser that cannot reach the source (DNS/IPv6 split,
// corporate filter, transient CloudFront block) must still get the REAL text
// the user asked for. This endpoint is the honest fallback: same extraction
// rules as the client, strict host allowlist, errors surface as errors —
// never a fabricated or silently stale body.

const FETCH_TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 30 * 60 * 1000; // products are immutable once issued
const CACHE_MAX = 200;

/** Hosts the viewer is ever allowed to proxy. Anything else is rejected. */
const ALLOWED_HOSTS = new Set([
  'www.spc.noaa.gov',
  'spc.noaa.gov',
  'mesonet.agron.iastate.edu',
]);

export interface ProductTextPayload {
  status: 'ok' | 'error';
  text?: string;
  graphicUrl?: string;
  error?: string;
  /** 'proxy' — lets the client tell fallback results apart in tests/logs. */
  via: 'proxy';
}

/** Validate a candidate URL: https only, allowlisted host, no credentials,
 * no non-default port, no userinfo tricks. Returns the normalized URL or
 * null. */
export function validateProductTextUrl(raw: string | null | undefined): URL | null {
  if (!raw || typeof raw !== 'string' || raw.length > 512) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (!ALLOWED_HOSTS.has(u.hostname)) return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '443') return null;
  return u;
}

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
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/^\s+/, '')
    .replace(/\s+$/, '');
  return text.length > 0 ? text : null;
}

/** Resolve the CURRENT issue's outlook graphic (page-embedded <img> first,
 * Valid-line HHMM fallback — mirrors the client rules). */
export function resolveOutlookGraphicUrl(html: string, day: 1 | 2 | 3): string | undefined {
  const img = new RegExp(`(day${day}otlk_(\\d{4})\\.png)`, 'i').exec(html);
  if (img) return `https://www.spc.noaa.gov/products/outlook/${img[1]}`;
  const valid = /Valid\s+\d{2}(\d{4})Z/i.exec(html);
  if (valid) return `https://www.spc.noaa.gov/products/outlook/day${day}otlk_${valid[1]}.png`;
  return undefined;
}

function outlookDayOf(url: string): 1 | 2 | 3 | null {
  const m = /day([123])otlk/i.exec(url);
  return m ? (Number(m[1]) as 1 | 2 | 3) : null;
}

// --------------------------------------------------------------------- cache

interface CacheEntry {
  expires: number;
  payload: ProductTextPayload;
  httpStatus: number;
}
const cache = new Map<string, CacheEntry>();

/** Test hook. */
export function resetProductTextCacheForTests(): void {
  cache.clear();
}

function cacheGet(key: string): CacheEntry | null {
  const e = cache.get(key);
  if (!e) return null;
  if (e.expires < Date.now()) {
    cache.delete(key);
    return null;
  }
  return e;
}

function cacheSet(key: string, entry: CacheEntry): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest != null) cache.delete(oldest);
  }
  cache.set(key, entry);
}

// --------------------------------------------------------------------- fetch

export interface ProductTextOutcome {
  httpStatus: number; // 200 / 404 / 502
  payload: ProductTextPayload;
  cache: 'hit' | 'miss';
}

export async function getProductText(url: URL): Promise<ProductTextOutcome> {
  const key = url.toString();
  const hit = cacheGet(key);
  if (hit) return { httpStatus: hit.httpStatus, payload: hit.payload, cache: 'hit' };

  let res: Response;
  try {
    res = await fetch(key, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': 'Updraft (updraft weather platform; product text fallback)' },
    });
  } catch (err) {
    return {
      httpStatus: 502,
      cache: 'miss',
      payload: {
        status: 'error',
        via: 'proxy',
        error: `Upstream source unreachable (${err instanceof Error ? err.message : 'network error'}).`,
      },
    };
  }
  if (res.status === 404) {
    return {
      httpStatus: 404,
      cache: 'miss',
      payload: { status: 'error', via: 'proxy', error: 'The product page no longer exists (HTTP 404).' },
    };
  }
  if (!res.ok) {
    return {
      httpStatus: 502,
      cache: 'miss',
      payload: { status: 'error', via: 'proxy', error: `Upstream source responded HTTP ${res.status}.` },
    };
  }

  const body = await res.text();
  const contentType = res.headers.get('content-type') ?? '';
  const isPlain = contentType.includes('text/plain') || !/<[a-z!]/i.test(body.slice(0, 256));
  const text = isPlain ? body.replace(/\r\n/g, '\n').trim() : extractPreText(body);
  if (!text) {
    return {
      httpStatus: 502,
      cache: 'miss',
      payload: {
        status: 'error',
        via: 'proxy',
        error: 'The product page loaded but no text body could be extracted.',
      },
    };
  }
  const day = outlookDayOf(key);
  const payload: ProductTextPayload = {
    status: 'ok',
    via: 'proxy',
    text,
    graphicUrl: day && !isPlain ? resolveOutlookGraphicUrl(body, day) : undefined,
  };
  cacheSet(key, { expires: Date.now() + CACHE_TTL_MS, payload, httpStatus: 200 });
  return { httpStatus: 200, payload, cache: 'miss' };
}
