import { describe, expect, it } from 'vitest';
import {
  SW_API_MAX_AGE_MS,
  SW_ASSETS_CACHE_MAX,
  SW_FRAME_CACHE_MAX,
  SW_FRAME_TTL_MS,
  SW_PRECACHE_URLS,
  SW_RESCUE_KEY,
  SW_SCRIPT_URL,
  SW_TILE_CACHE_MAX,
  SW_TILE_HOSTS,
  SW_TILE_MAX_AGE_MS,
  frameSwSameBucket,
  isCacheableApiGet,
  isStaleUpdraftCache,
  isTileHost,
  swCacheNames,
  swParseMaxAgeSec,
  swRouteFor,
  swTileFreshUntilMs,
  swTileServeFresh,
  tileCacheTrimCount,
} from './sw-rules';
import { FRAME_TTL_MS } from './frames';

const ORIGIN = 'https://updraft.example';

describe('isTileHost', () => {
  it('matches every shipped tile host exactly', () => {
    expect(isTileHost('mesonet.agron.iastate.edu')).toBe(true);
    expect(isTileHost('realearth.ssec.wisc.edu')).toBe(true);
    expect(isTileHost('basemaps.cartocdn.com')).toBe(true);
    expect(isTileHost('server.arcgisonline.com')).toBe(true);
  });

  it('matches subdomains but rejects look-alike hosts', () => {
    expect(isTileHost('a.basemaps.cartocdn.com')).toBe(true);
    expect(isTileHost('notcartocdn.com')).toBe(false);
    expect(isTileHost('evil-mesonet.agron.iastate.edu.evil.com')).toBe(false);
    expect(isTileHost('iastate.edu')).toBe(false);
  });
});

describe('swRouteFor', () => {
  it('routes same-origin navigations to the app shell', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/`), 'GET', ORIGIN, true)).toBe('app-shell');
    expect(swRouteFor(new URL(`${ORIGIN}/live?mode=models`), 'GET', ORIGIN, true)).toBe('app-shell');
  });

  it('routes same-origin /assets/* to cache-first build assets', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/assets/index-a1b2c3.js`), 'GET', ORIGIN)).toBe('build-asset');
  });

  it('routes same-origin /api/* GETs to network-first api-json', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/api/lsr`), 'GET', ORIGIN)).toBe('api-json');
    expect(swRouteFor(new URL(`${ORIGIN}/api/trpc/models.runs?batch=1`), 'GET', ORIGIN)).toBe('api-json');
  });

  it('routes same-origin /api/frames/* national mosaic frames to bucket-fresh frame SWR (v14 Wave 6)', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/api/frames/n0q/3/m10m.png`), 'GET', ORIGIN)).toBe('frame');
    expect(swRouteFor(new URL(`${ORIGIN}/api/frames/n0q/14/m55m.png`), 'GET', ORIGIN)).toBe('frame');
    // Non-GET frame requests still pass straight through.
    expect(swRouteFor(new URL(`${ORIGIN}/api/frames/n0q/3/m10m.png`), 'POST', ORIGIN)).toBe('pass-through');
  });

  it('routes same-origin /api/tiles/* proxied tiles to SWR map-tile (v11 Wave 2D)', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/api/tiles/ridge/USCOMP-N0Q-202608040230/3/2/4.png`), 'GET', ORIGIN)).toBe(
      'map-tile',
    );
    expect(swRouteFor(new URL(`${ORIGIN}/api/tiles/glm/3/2/4.png`), 'GET', ORIGIN)).toBe('map-tile');
    // Non-GET tile requests still pass straight through.
    expect(swRouteFor(new URL(`${ORIGIN}/api/tiles/glm/3/2/4.png`), 'POST', ORIGIN)).toBe('pass-through');
  });

  it('never caches non-GETs (mcd POSTs pass straight through)', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/api/trpc/spc.mcd`), 'POST', ORIGIN)).toBe('pass-through');
    expect(swRouteFor(new URL(`https://mesonet.agron.iastate.edu/cache/tile.py/x.png`), 'POST', ORIGIN)).toBe(
      'pass-through',
    );
  });

  it('routes tile hosts to stale-while-revalidate and everything else to pass-through', () => {
    expect(swRouteFor(new URL('https://server.arcgisonline.com/ArcGIS/tile/5/9/12'), 'GET', ORIGIN)).toBe('map-tile');
    expect(swRouteFor(new URL('https://realearth.ssec.wisc.edu/tiles/x/1/2.png'), 'GET', ORIGIN)).toBe('map-tile');
    expect(swRouteFor(new URL('https://fonts.googleapis.com/css2?family=Inter'), 'GET', ORIGIN)).toBe('pass-through');
    expect(swRouteFor(new URL('https://api.weather.gov/alerts/active'), 'GET', ORIGIN)).toBe('pass-through');
  });

  it('routes other same-origin statics (images, icons) to static-file', () => {
    expect(swRouteFor(new URL(`${ORIGIN}/img/ch05-supercell.jpg`), 'GET', ORIGIN)).toBe('static-file');
    expect(swRouteFor(new URL(`${ORIGIN}/logo.svg`), 'GET', ORIGIN)).toBe('static-file');
  });
});

describe('isCacheableApiGet', () => {
  it('accepts GET /api/* only', () => {
    expect(isCacheableApiGet(new URL(`${ORIGIN}/api/model-frame?x=1`), 'GET')).toBe(true);
    expect(isCacheableApiGet(new URL(`${ORIGIN}/api/model-frame?x=1`), 'get')).toBe(true);
    expect(isCacheableApiGet(new URL(`${ORIGIN}/api/model-frame?x=1`), 'POST')).toBe(false);
    expect(isCacheableApiGet(new URL(`${ORIGIN}/img/CREDITS.json`), 'GET')).toBe(false);
  });
});

describe('constant caches + old-cache purge (v13)', () => {
  it('builds the CONSTANT updraft-{kind} family (never per-build)', () => {
    const names = swCacheNames();
    expect(names.shell).toBe('updraft-shell');
    expect(names.assets).toBe('updraft-assets');
    expect(names.frames).toBe('updraft-frames'); // v14 Wave 6
    expect(names.meta).toBe('updraft-meta');
    expect(Object.values(names)).toHaveLength(7);
  });

  it('flags every historical per-build cache for deletion but keeps the constant set and foreign caches', () => {
    expect(isStaleUpdraftCache('updraft-shell-v2026-08-04T11:00:00.000Z')).toBe(true);
    expect(isStaleUpdraftCache('updraft-tiles-vb1')).toBe(true);
    expect(isStaleUpdraftCache('updraft-api-vanything')).toBe(true);
    expect(isStaleUpdraftCache('updraft-shell')).toBe(false);
    expect(isStaleUpdraftCache('updraft-static')).toBe(false);
    expect(isStaleUpdraftCache('updraft-meta')).toBe(false);
    expect(isStaleUpdraftCache('workbox-precise-v1')).toBe(false);
  });

  it('ships the one-shot rescue marker', () => {
    expect(SW_RESCUE_KEY).toBe('/__updraft_rescue_v13');
    expect(SW_ASSETS_CACHE_MAX).toBe(300);
  });

  it('registers a STABLE cache-busting script URL (bump only when sw.js changes)', () => {
    expect(SW_SCRIPT_URL).toMatch(/^\/sw\.js\?v=\d+$/);
    // Not a build timestamp — per-build URLs reinstall the worker every deploy.
    expect(SW_SCRIPT_URL).not.toContain('T');
  });
});

describe('cache windows + trim', () => {
  it('ships the documented limits (24 h tiles, ~400 cap, 5 min api)', () => {
    expect(SW_TILE_MAX_AGE_MS).toBe(86_400_000);
    expect(SW_TILE_CACHE_MAX).toBe(400);
    expect(SW_API_MAX_AGE_MS).toBe(300_000);
    expect(SW_TILE_HOSTS).toHaveLength(4);
    // v13: precache is '/' ONLY — '/live' with cache.add's Accept: */*
    // historically cached a 404 JSON body as the shell.
    expect(SW_PRECACHE_URLS).toEqual(['/']);
  });

  it('tileCacheTrimCount deletes exactly the overflow', () => {
    expect(tileCacheTrimCount(399)).toBe(0);
    expect(tileCacheTrimCount(400)).toBe(0);
    expect(tileCacheTrimCount(405)).toBe(5);
  });

  it('frame cache freshness is the server content bucket, cap covers two buckets (v14 Wave 6)', () => {
    // Single source of truth: src/lib/frames.ts FRAME_TTL_MS.
    expect(SW_FRAME_TTL_MS).toBe(FRAME_TTL_MS);
    expect(SW_FRAME_TTL_MS).toBe(300_000);
    // 15 regions × 10 offsets = 150 frames per bucket; cap ≥ 2 buckets.
    expect(SW_FRAME_CACHE_MAX).toBeGreaterThanOrEqual(300);
  });

  it('swParseMaxAgeSec reads the origin max-age contract', () => {
    expect(swParseMaxAgeSec('public, max-age=300')).toBe(300);
    expect(swParseMaxAgeSec('public, max-age=86400, immutable')).toBe(86400);
    expect(swParseMaxAgeSec('MAX-AGE=60')).toBe(60);
    expect(swParseMaxAgeSec('no-store')).toBeNull();
    expect(swParseMaxAgeSec('max-age=0')).toBeNull();
    expect(swParseMaxAgeSec(null)).toBeNull();
  });

  it('swTileFreshUntilMs honors origin max-age over the 24 h blanket window (v14 Wave 8)', () => {
    const t0 = 1_800_000_000_000;
    // Non-timestamped "latest" products (site RIDGE -0, MRMS q2, GLM/sat
    // latest) carry ~5-min max-ages — they must go stale after 5 min, not 24 h.
    expect(swTileFreshUntilMs(t0, 'public, max-age=300')).toBe(t0 + 300_000);
    // Timestamped immutable frames keep their 24 h serve window.
    expect(swTileFreshUntilMs(t0, 'public, max-age=86400, immutable')).toBe(t0 + 86_400_000);
    // Headerless/opaque fallback stays 24 h.
    expect(swTileFreshUntilMs(t0, null)).toBe(t0 + SW_TILE_MAX_AGE_MS);
  });

  it('swTileServeFresh serves first only inside the fresh-until stamp', () => {
    const t0 = 1_800_000_000_000;
    const until = swTileFreshUntilMs(t0, 'public, max-age=300');
    expect(swTileServeFresh(until, 60_000, t0 + 60_000)).toBe(true); // inside origin window
    expect(swTileServeFresh(until, 301_000, t0 + 301_000)).toBe(false); // past origin max-age
    // Legacy entries (no stamp): 24 h age window, age-unknown = always fresh.
    expect(swTileServeFresh(null, 60_000, t0 + 60_000)).toBe(true);
    expect(swTileServeFresh(null, SW_TILE_MAX_AGE_MS + 1, t0 + SW_TILE_MAX_AGE_MS + 1)).toBe(false);
    expect(swTileServeFresh(null, null, t0 + 999_000_000)).toBe(true);
  });

  it('frameSwSameBucket serves instantly only inside the current bucket', () => {
    const t0 = 5 * SW_FRAME_TTL_MS + 10_000; // 10 s into bucket 5
    expect(frameSwSameBucket(t0, t0 + 60_000)).toBe(true); // same bucket
    expect(frameSwSameBucket(t0, t0 + SW_FRAME_TTL_MS)).toBe(false); // rolled
    expect(frameSwSameBucket(t0, t0 - 20_000)).toBe(false); // previous bucket
  });
});
