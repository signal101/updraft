// Service-worker routing rules (v11 Wave 2B) — PURE functions, unit-tested
// here and mirrored in the hand-rolled worker at public/sw.js (a worker
// can't import TS, so sw.js re-implements these tables; KEEP IN SYNC).
//
// Strategy summary:
//   - app-shell   navigation requests → network-first, offline falls back to
//                 the precached shell (index.html serves every SPA route).
//   - build-asset same-origin /assets/* → cache-first (Vite-hashed,
//                 immutable) — this is the runtime "precache" of the built
//                 bundle.
//   - static-file other same-origin GETs (/img, /icons, /logo.svg, …) →
//                 network-first with a cache fallback to the last copy.
//   - map-tile    radar/satellite/basemap tile hosts AND same-origin
//                 /api/tiles/* (the server tile cache proxy, v11 Wave 2D) →
//                 stale-while-revalidate honoring the origin's cache-control
//                 max-age (x-sw-fresh-until stamp; 24 h fallback),
//                 ~400-entry LRU-ish trim.
//   - frame       same-origin /api/frames/* (v14 Wave 6 national mosaic
//                 frames) → SWR keyed on the 5-min content bucket: a cached
//                 frame from the CURRENT bucket serves instantly (repeat
//                 paints/loop scrubs cost zero network) while a background
//                 revalidate refreshes it; older buckets wait for network,
//                 offline falls back to the last complete frame.
//   - api-json    same-origin /api/* GETs → network-first with a 5-min cache
//                 fallback. Non-GETs (tRPC mutations, sounding/mcd POSTs)
//                 pass straight through — only safe GETs are cached.
//   - pass-through everything else (fonts, cross-origin APIs) → network.

import { FRAME_TTL_MS } from './frames';

/** Tile hosts cached stale-while-revalidate (verified against the live map
 * sources 2026-08-04): IEM NEXRAD/MRMS tiles, RealEarth GOES tiles, CARTO
 * dark basemap, Esri World Imagery basemap. */
export const SW_TILE_HOSTS = [
  'mesonet.agron.iastate.edu',
  'realearth.ssec.wisc.edu',
  'basemaps.cartocdn.com',
  'server.arcgisonline.com',
] as const;

export type SwRoute = 'app-shell' | 'build-asset' | 'static-file' | 'map-tile' | 'frame' | 'api-json' | 'pass-through';

/** Tile cache freshness window (24 h) and entry cap (~400, LRU-ish trim). */
export const SW_TILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SW_TILE_CACHE_MAX = 400;

/** Frame cache (v14 Wave 6): freshness is the server's 5-min content
 * bucket (imported from frames.ts — single source of truth), cap covers
 * two full buckets of 150 frames + margin. A cached frame is served
 * instantly ONLY while it belongs to the current bucket; the URL is
 * stable across buckets, so the bucket test is the whole contract. */
export const SW_FRAME_TTL_MS = FRAME_TTL_MS;
// 300 std frames (2 buckets × 150) + hi-DPI viewport variants (v14 Wave 7).
export const SW_FRAME_CACHE_MAX = 400;

/** True when a cached frame stamped at `cachedAtMs` still belongs to the
 * current content bucket at `nowMs` — i.e., it is safe to serve instantly. */
export function frameSwSameBucket(cachedAtMs: number, nowMs: number): boolean {
  return Math.floor(cachedAtMs / SW_FRAME_TTL_MS) === Math.floor(nowMs / SW_FRAME_TTL_MS);
}

/** Pull max-age seconds out of a Cache-Control header (null when absent or
 * unparsable). Mirrors parseUpstreamMaxAge in api/weather/tiles.ts. */
export function swParseMaxAgeSec(cacheControl: string | null): number | null {
  if (!cacheControl) return null;
  const m = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(cacheControl);
  if (!m) return null;
  const sec = Number(m[1]);
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

/** Absolute ms timestamp until which a cached tile may be served WITHOUT
 * waiting on a revalidation (stamped as x-sw-fresh-until at cache-put time).
 * The origin's own max-age is the freshness contract: non-timestamped
 * products (site RIDGE `-0` latest scans, MRMS q2 statics, GLM/sat latest)
 * carry ~5-min max-ages, and serving them for the blanket 24 h window meant
 * hours-old "latest" tiles (v14 Wave 8 audit). Headerless/opaque entries
 * keep the legacy 24 h window. */
export function swTileFreshUntilMs(cachedAtMs: number, cacheControl: string | null): number {
  const maxAgeSec = swParseMaxAgeSec(cacheControl);
  return cachedAtMs + (maxAgeSec != null ? maxAgeSec * 1000 : SW_TILE_MAX_AGE_MS);
}

/** True when a cached tile stamped `freshUntilMs` is still serve-first at
 * `nowMs` (past it, the worker revalidates BEFORE serving; offline still
 * falls back to the stale copy). Legacy entries without the stamp
 * (freshUntilMs null) use the 24 h age window. */
export function swTileServeFresh(freshUntilMs: number | null, ageMs: number | null, nowMs: number): boolean {
  if (freshUntilMs != null && Number.isFinite(freshUntilMs)) return nowMs < freshUntilMs;
  return ageMs === null || ageMs < SW_TILE_MAX_AGE_MS;
}

/** /api/* GET cache fallback window (5 min). */
export const SW_API_MAX_AGE_MS = 5 * 60 * 1000;

/** URLs precached at install (v13: ONLY '/', and the worker fetches it with
 * an explicit `Accept: text/html` — cache.add's wildcard Accept once cached
 * a 404 JSON body as the "/live" shell when the server gated the SPA
 * fallback on Accept). */
export const SW_PRECACHE_URLS = ['/'] as const;

/** Cache family (v13: CONSTANT names — never per-build). Per-build names
 * (`updraft-{kind}-v{build}`) made every deploy mass-delete the old caches
 * on activate, so any offline/error-window navigation fell back to a stale
 * shell whose hashed assets were already gone → unbootable page. One shared
 * assets cache is safe because Vite asset URLs are content-hashed. */
export interface SwCacheNames {
  shell: string;
  assets: string;
  tiles: string;
  frames: string;
  api: string;
  statics: string;
  meta: string;
}

export function swCacheNames(): SwCacheNames {
  return {
    shell: 'updraft-shell',
    assets: 'updraft-assets',
    tiles: 'updraft-tiles',
    frames: 'updraft-frames', // v14 Wave 6 national mosaic frames
    api: 'updraft-api',
    statics: 'updraft-static',
    meta: 'updraft-meta', // rescue marker + future flags — never purged
  };
}

/** One-shot rescue marker (cache key in updraft-meta): on first activate
 * after the v13 fix, every open window client is force-navigated once so
 * bricked blank tabs recover with zero page JS. Fires exactly once per
 * profile — routine updates never yank open tabs. v14 Wave 4C narrows the
 * trigger: only when legacy updraft-* caches existed at activate (a true
 * old-worker replacement); first-ever installs keep their healthy tab. */
export const SW_RESCUE_KEY = '/__updraft_rescue_v13';

/** Registered service-worker script URL. The ?v=N token is STABLE (not
 * per-build): a per-build token made every deploy reinstall the worker and
 * mass-delete caches mid-session. Bump N ONLY when public/sw.js changes —
 * the new query string cache-busts Cloudflare's edge cache (which holds
 * /sw.js for hours otherwise) so worker fixes propagate immediately. */
export const SW_SCRIPT_URL = '/sw.js?v=17';

/** Shared assets cache cap (hashed bundles from many deploys). */
export const SW_ASSETS_CACHE_MAX = 300;

/** True when a cache name belongs to the updraft family but is NOT part of
 * the current set → deleted on activate (purges every historical per-build
 * cache, e.g. updraft-shell-v2026-08-04…, and foreign updraft-* poison). */
export function isStaleUpdraftCache(name: string): boolean {
  if (!name.startsWith('updraft-')) return false;
  const keep = new Set(Object.values(swCacheNames()));
  return !keep.has(name);
}

/** True when the hostname is a cached map-tile host (exact or subdomain). */
export function isTileHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return SW_TILE_HOSTS.some((host) => h === host || h.endsWith(`.${host}`));
}

/** True when this request is a cacheable API read: same-origin /api/*,
 * GET only. Everything else (POST sounding/mcd/mutation bodies, non-API
 * paths) must never be served from cache. */
export function isCacheableApiGet(url: URL, method: string): boolean {
  return method.toUpperCase() === 'GET' && url.pathname.startsWith('/api/');
}

/**
 * Route a request to its cache strategy. `sameOrigin` is the worker's
 * origin (self.location.origin) — cross-origin requests can only be
 * map-tile or pass-through. `isNavigation` mirrors request.mode ===
 * 'navigate' in the worker (pure here so tests can drive it).
 */
export function swRouteFor(url: URL, method: string, sameOrigin: string, isNavigation = false): SwRoute {
  const m = method.toUpperCase();
  if (m !== 'GET') return 'pass-through';
  if (url.origin === sameOrigin) {
    if (isNavigation) return 'app-shell';
    if (url.pathname.startsWith('/assets/')) return 'build-asset';
    // v11 Wave 2D: proxied map tiles are TILES, not JSON — SWR with the
    // cross-origin tile hosts so repeat views/loops serve from the SW cache.
    if (url.pathname.startsWith('/api/tiles/')) return 'map-tile';
    // v14 Wave 6: national mosaic frames get their own bucket-fresh SWR —
    // never the 24 h tile policy (day-old radar) and never the 5-min JSON
    // fallback (thrash + no instant repeat paint).
    if (url.pathname.startsWith('/api/frames/')) return 'frame';
    if (isCacheableApiGet(url, m)) return 'api-json';
    return 'static-file';
  }
  if (isTileHost(url.hostname)) return 'map-tile';
  return 'pass-through';
}

/** Trim policy for the tile cache: given entry count, how many of the
 * oldest (insertion-ordered cache.keys()) entries to delete. LRU-ish —
 * cache hits re-put their response to refresh recency in the worker. */
export function tileCacheTrimCount(size: number, max = SW_TILE_CACHE_MAX): number {
  return Math.max(0, size - max);
}
