/* Updraft service worker (v13 — outage hotfix) — hand-rolled, no deps.
 *
 * Offline app shell + runtime caching:
 *   - precache: / only, fetched with Accept: text/html (cache.add's default
 *     wildcard Accept historically cached a 404 JSON body as the shell)
 *   - /assets/*            → cache-first (Vite-hashed, immutable). One SHARED
 *     assets cache across builds: content-hashed URLs never collide, so an
 *     offline-served older shell can still find its scripts.
 *   - other same-origin GETs (/img, /icons…) → network-first, cache fallback
 *   - map tiles (IEM mesonet, RealEarth, CARTO, Esri, + same-origin
 *     /api/tiles/* proxied tiles) → stale-while-revalidate honoring the
 *     origin's cache-control max-age (24 h fallback when absent),
 *     ~400-entry LRU-ish trim
 *   - /api/frames/* (v14 Wave 6 national mosaic frames) → SWR keyed on the
 *     5-min content bucket: a cached frame from the CURRENT bucket serves
 *     instantly (repeat paints/loop scrubs cost zero network) with a
 *     background revalidate; older buckets wait for network, offline falls
 *     back to the last complete frame
 *   - /api/* GETs          → network-first, 5-min cache fallback
 *   - everything else (POST mcd/mutations, cross-origin) → network
 *
 * v13 outage lessons (blank page + spinner for returning users):
 *   1. Cache names are CONSTANT (not per-build). Per-build names meant every
 *      deploy mass-deleted the old caches on activate, so any offline/
 *      error-window navigation fell back to a stale shell whose hashed
 *      assets were already deleted → dead page that could never boot.
 *   2. skipWaiting is UNCONDITIONAL. Waiting for page JS to post
 *      SKIP_WAITING is a deadlock when the page can no longer run JS.
 *   3. RESCUE: on first activate AFTER REPLACING AN OLDER WORKER (legacy
 *      updraft-* caches present), every open window client is force-
 *      navigated once (marker in updraft-meta). Bricked tabs recover with
 *      zero page JS and zero user action; routine updates never yank tabs.
 *      v14 Wave 4C: a first-ever install has no legacy caches and no brick,
 *      so it does NOT navigate — yanking a healthy tab mid-first-paint was
 *      itself a user-visible glitch ("the page reloads itself").
 *   4. Activate purges every updraft-* cache outside the current set —
 *      this wipes all historical per-build caches and their poison.
 *
 * Registered as /sw.js?v=17 (src/lib/sw-rules.ts SW_SCRIPT_URL): the stable
 * token cache-busts the CDN edge cache — BUMP IT whenever this file changes.
 *
 * KEEP IN SYNC with src/lib/sw-rules.ts (the unit-tested pure rules). */

const CACHES = {
  shell: 'updraft-shell',
  assets: 'updraft-assets',
  tiles: 'updraft-tiles',
  frames: 'updraft-frames', // v14 Wave 6 national mosaic frames
  api: 'updraft-api',
  statics: 'updraft-static',
  meta: 'updraft-meta', // rescue marker + future flags — never purged
};
const CURRENT_CACHES = new Set(Object.values(CACHES));
/** One-shot rescue marker (cache key in updraft-meta). */
const RESCUE_KEY = '/__updraft_rescue_v13';

const TILE_HOSTS = [
  'mesonet.agron.iastate.edu',
  'realearth.ssec.wisc.edu',
  'basemaps.cartocdn.com',
  'server.arcgisonline.com',
];
const TILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const TILE_CACHE_MAX = 400;
/** v14 Wave 6: frame freshness = the server's 5-min content bucket
 * (src/lib/frames.ts FRAME_TTL_MS — KEEP IN SYNC); cap covers two full
 * buckets of 150 frames + margin. */
const FRAME_TTL_MS = 300 * 1000;
const FRAME_CACHE_MAX = 400; // 2×150 std + hi-DPI viewport variants (Wave 7)
const ASSETS_CACHE_MAX = 300; // hashed bundles from many deploys — LRU-ish cap
const API_MAX_AGE_MS = 5 * 60 * 1000;
const PRECACHE_URLS = ['/'];

// ---------------------------------------------------------------- helpers

function isTileHost(hostname) {
  const h = hostname.toLowerCase();
  return TILE_HOSTS.some((host) => h === host || h.endsWith(`.${host}`));
}

/** Pull max-age seconds out of a Cache-Control header (null when absent).
 * KEEP IN SYNC with swParseMaxAgeSec in src/lib/sw-rules.ts. */
function parseMaxAgeSec(cacheControl) {
  if (!cacheControl) return null;
  const m = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(cacheControl);
  if (!m) return null;
  const sec = Number(m[1]);
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

/** Clone with an x-sw-cached-at stamp so freshness windows survive Cache
 * API storage, plus x-sw-fresh-until = cached-at + the ORIGIN response's
 * cache-control max-age (the origin's own freshness contract — non-
 * timestamped "latest" products carry ~5-min max-ages and must not serve
 * for the blanket 24 h tile window; headerless responses keep 24 h).
 * Opaque responses can't be re-headed — they cache as-is and are treated as
 * age-unknown (always served, always revalidated). */
async function stamped(response) {
  if (response.type === 'opaque' || response.type === 'opaqueredirect') return response;
  const headers = new Headers(response.headers);
  const now = Date.now();
  headers.set('x-sw-cached-at', String(now));
  const maxAgeSec = parseMaxAgeSec(response.headers.get('cache-control'));
  headers.set('x-sw-fresh-until', String(now + (maxAgeSec != null ? maxAgeSec * 1000 : TILE_MAX_AGE_MS)));
  const body = await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function cachedAgeMs(response) {
  const at = Number(response.headers.get('x-sw-cached-at'));
  return Number.isFinite(at) && at > 0 ? Date.now() - at : null;
}

async function putIn(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
}

/** LRU-ish trim: cache.keys() is insertion-ordered, so delete the oldest
 * entries beyond the cap. Hits re-put to refresh recency. */
async function trimCache(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - max;
  for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
}

// ---------------------------------------------------------------- lifecycle

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHES.shell);
      // Explicit Accept: text/html — cache.add()'s wildcard Accept once
      // cached a 404 JSON body as the shell (server used to gate the SPA
      // fallback on Accept). addAll() rejects wholesale on one 404 anyway.
      await Promise.allSettled(
        PRECACHE_URLS.map((u) => cache.add(new Request(u, { headers: { accept: 'text/html' } }))),
      );
      // ALWAYS activate immediately — waiting for page JS is a deadlock for
      // clients whose page can no longer boot.
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('message', (event) => {
  // Tolerate legacy pages that still post SKIP_WAITING.
  if (event.data && event.data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      // Purge every updraft-* cache outside the current constant set — wipes
      // all historical per-build caches (updraft-*-v<build>) and any poison.
      const legacy = names.filter((n) => n.startsWith('updraft-') && !CURRENT_CACHES.has(n));
      await Promise.all(legacy.map((n) => caches.delete(n)));
      await self.clients.claim();
      // One-shot rescue: clients bricked by the old design (blank page, dead
      // JS) cannot recover themselves — force ONE navigation per open tab so
      // each lands on a fresh network shell. The meta marker makes this fire
      // exactly once per profile, so later updates never yank open tabs.
      //
      // v14 Wave 4C: fire ONLY when legacy caches actually existed — i.e.,
      // this activation replaced an older worker whose tabs may be bricked.
      // A first-ever install has no legacy caches and no brick; navigating
      // then yanks a HEALTHY tab mid-first-paint (the "page reloads itself
      // seconds after the map appears" glitch caught in UX repros).
      const meta = await caches.open(CACHES.meta);
      if (legacy.length > 0 && !(await meta.match(RESCUE_KEY))) {
        await meta.put(RESCUE_KEY, new Response(String(Date.now())));
        const wins = await self.clients.matchAll({ type: 'window' });
        await Promise.allSettled(wins.map((w) => w.navigate(w.url)));
      }
    })(),
  );
});

// ---------------------------------------------------------------- strategies

/** Navigations: network-first; offline falls back to the precached shell
 * (index.html serves every SPA route). Only ok responses are cached. */
async function appShell(request) {
  try {
    const response = await fetch(request);
    if (response.ok) await putIn(CACHES.shell, request, response.clone());
    return response;
  } catch (err) {
    const cache = await caches.open(CACHES.shell);
    return (
      (await cache.match(request)) ||
      (await cache.match('/')) ||
      new Response('<h1>Offline</h1><p>Updraft is cached but this page was never visited online.</p>', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      })
    );
  }
}

/** Vite-hashed build assets: cache-first against the SHARED assets cache
 * (content hashes never collide, so entries stay valid across deploys). */
async function buildAsset(request) {
  const cache = await caches.open(CACHES.assets);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      void trimCache(CACHES.assets, ASSETS_CACHE_MAX);
    }
    return response;
  } catch (err) {
    // Never let respondWith reject — a clean 504 beats an opaque net error.
    return new Response('', { status: 504, statusText: 'asset fetch failed' });
  }
}

/** Other same-origin statics (/img, /icons…): network-first, cache
 * fallback so the shell never breaks offline. */
async function staticFile(request) {
  const cache = await caches.open(CACHES.statics);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}

/** Map tiles: stale-while-revalidate keyed on the ORIGIN's freshness. Serve
 * the cached tile immediately (revalidating in the background) only until
 * its x-sw-fresh-until stamp (origin max-age at cache-put); past it the tile
 * is refreshed BEFORE use so non-timestamped "latest" products (site RIDGE
 * -0 scans, MRMS q2 statics, GLM/sat latest) never render hours-old data.
 * Legacy entries without the stamp keep the 24 h age window; offline still
 * falls back to the last copy. */
async function mapTile(request) {
  const cache = await caches.open(CACHES.tiles);
  const hit = await cache.match(request);
  const age = hit ? cachedAgeMs(hit) : null;
  const until = hit ? Number(hit.headers.get('x-sw-fresh-until')) : NaN;
  const fresh =
    hit && (Number.isFinite(until) ? Date.now() < until : age === null || age < TILE_MAX_AGE_MS);

  const revalidate = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, await stamped(response.clone()));
        void trimCache(CACHES.tiles, TILE_CACHE_MAX);
      }
      return response;
    })
    .catch(() => null);

  if (fresh) {
    // SWR: cached copy now, refresh in the background.
    void revalidate;
    return hit;
  }
  const response = await revalidate;
  if (response) return response;
  if (hit) return hit; // offline — last-viewed tile wins over an error
  return new Response('', { status: 503 });
}

/** National mosaic frames (v14 Wave 6): bucket-fresh SWR. A cached frame
 * belonging to the CURRENT 5-min content bucket serves instantly (repeat
 * paints and loop scrubs cost zero network) while a background revalidate
 * refreshes it; an older-bucket frame waits for the network; offline or
 * upstream failure falls back to the last complete frame — a slightly-old
 * complete frame beats a hole in the loop. */
async function framePng(request) {
  const cache = await caches.open(CACHES.frames);
  const hit = await cache.match(request);
  const stamp = hit ? Number(hit.headers.get('x-sw-cached-at')) : NaN;
  const sameBucket =
    Number.isFinite(stamp) &&
    Math.floor(stamp / FRAME_TTL_MS) === Math.floor(Date.now() / FRAME_TTL_MS);

  const revalidate = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, await stamped(response.clone()));
        void trimCache(CACHES.frames, FRAME_CACHE_MAX);
      }
      return response;
    })
    .catch(() => null);

  if (sameBucket) {
    // SWR: cached copy now, refresh in the background.
    void revalidate;
    return hit;
  }
  const response = await revalidate;
  if (response && response.ok) return response;
  if (response && !hit) return response; // propagate a real 4xx/5xx when nothing cached
  if (hit) return hit; // offline/5xx — old complete frame beats a hole
  return new Response('', { status: 503 });
}

/** /api/* GETs: network-first with a 5-min cache fallback. Non-GETs never
 * reach here (routed to pass-through). */
async function apiJson(request) {
  const cache = await caches.open(CACHES.api);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, await stamped(response.clone()));
    return response;
  } catch (err) {
    const hit = await cache.match(request);
    const age = hit ? cachedAgeMs(hit) : null;
    if (hit && (age === null || age < API_MAX_AGE_MS)) return hit;
    return new Response(JSON.stringify({ error: 'offline', cached: Boolean(hit) }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }
}

// ---------------------------------------------------------------- fetch

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // mcd POSTs, mutations: network only

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  const isNavigation = request.mode === 'navigate';

  if (sameOrigin && isNavigation) {
    event.respondWith(appShell(request));
  } else if (sameOrigin && url.pathname.startsWith('/assets/')) {
    event.respondWith(buildAsset(request));
  } else if (sameOrigin && url.pathname.startsWith('/api/tiles/')) {
    // Proxied map tiles (v11 Wave 2D): SWR like the origin tile hosts.
    event.respondWith(mapTile(request));
  } else if (sameOrigin && url.pathname.startsWith('/api/frames/')) {
    // National mosaic frames (v14 Wave 6): bucket-fresh SWR — never the
    // 24 h tile policy (day-old radar), never the JSON fallback.
    event.respondWith(framePng(request));
  } else if (sameOrigin && url.pathname.startsWith('/api/')) {
    event.respondWith(apiJson(request));
  } else if (sameOrigin) {
    event.respondWith(staticFile(request));
  } else if (isTileHost(url.hostname)) {
    event.respondWith(mapTile(request));
  }
  // Everything else (cross-origin fonts/APIs): default network behavior.
});
