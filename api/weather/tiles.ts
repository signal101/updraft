// Server tile cache proxy (v11 Wave 2D) — the first-visit latency fix.
// Tiles used to load DIRECT from origin (mesonet.agron.iastate.edu ~0.7–0.9 s
// per tile, realearth.ssec.wisc.edu similar, no CDN). This route fronts both
// origins with a two-tier server-side cache so the FIRST load anywhere warms
// every later user, and loop playback hits immutable-frame disk cache:
//
//   GET /api/tiles/{kind}/{...path}
//     kind=ridge  IEM tile.py      /api/tiles/ridge/USCOMP-N0Q-202608040230/3/2/4.png
//                  (also site RIDGE latest-scan tokens + nexrad-eet/q2-* statics)
//     kind=sat    RealEarth ABI    /api/tiles/sat/G19-ABI-CONUS-geo-color[/20260804/023000]/3/2/4.png
//     kind=glm    RealEarth GLM    /api/tiles/glm/3/2/4.png
//
// Strict per-kind allow-list regexes — this is NOT an open proxy. Two-tier
// cache keyed by upstream URL: in-memory LRU (~4000 entries — a full ridge
// warm pass is ~2.5–3k tiles) + filesystem
// LRU (~2 GB, ~/.cache/updraft-tiles). TTL doctrine: timestamped frames
// are immutable history (serve 24 h, retain 7 d); current frames respect the
// upstream Cache-Control max-age (IEM sends 300) else 5 min; 404s cache 60 s.
// IEM's ~334 B empty-coverage tiles are VALID responses and cache normally.
// Parallel-fetch dedup via an in-flight map; upstream timeout 12 s; one
// quick RETRY (v13 Wave 3G — a single transient IEM 5xx on a never-cached
// tile used to surface as a client 502 hole in the mosaic loop) → serve
// stale when present, else 502. Responses carry `Cache-Control: public,
// max-age=…` (+ immutable for stamped frames) and `access-control-allow-
// origin: *` so the browser + service worker cache them canvas-safely.
// v14 Wave 4: a background WARMER (startRidgeWarmer, wired in boot.ts)
// keeps the latest USCOMP frames' CONUS z3–z6 tiles hot through this cache
// so the first user never eats cold IEM latency tile-by-tile.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { etagMatches, weakEtag } from "../etag";
import { USER_AGENT } from "./upstream";

// ------------------------------------------------------------ URL allow-list

const RIDGE_FRAME_RE = /^(USCOMP-N0Q-(\d{12})|[KPTH][A-Z0-9]{3}-(N0Q|N0B|N0U|N0S|NET|N0Z)-0)$/;
const IEM_STATIC_RE = /^(nexrad-eet|q2-(n1p|hsr|p24h|p48h|p72h))$/;
const SAT_PRODUCT_RE = /^G1[89]-ABI-(CONUS|FD|MESO[12])-[A-Za-z0-9-]{1,40}$/;
const GLM_PRODUCT_ID = "GOESEastGLMFEDRadC";
const SAT_STAMP_RE = /^\d{8}$/;
const SAT_HMS_RE = /^\d{6}$/;
const ZXY_RE = /^(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/;

const IEM_TILE = "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0";
const REALEARTH_TILE = "https://realearth.ssec.wisc.edu/tiles";
const MAX_Z = 18;

export interface UpstreamTile {
  /** Full upstream URL — also the cache key. */
  url: string;
  kind: "ridge" | "sat" | "glm";
  /** Timestamped historical frame (immutable — never changes once built). */
  timestamped: boolean;
}

/** Validate a slippy z/x/y triple (z ≤ 18, x/y inside the grid). */
function parseZxy(s: string): { z: number; x: number; y: number } | null {
  const m = ZXY_RE.exec(s);
  if (!m) return null;
  const z = Number(m[1]);
  const x = Number(m[2]);
  const y = Number(m[3]);
  if (!Number.isInteger(z) || z < 0 || z > MAX_Z) return null;
  const size = 2 ** z;
  if (!Number.isInteger(x) || x < 0 || x >= size) return null;
  if (!Number.isInteger(y) || y < 0 || y >= size) return null;
  return { z, x, y };
}

/**
 * Map a request path suffix (everything after /api/tiles/) to an upstream
 * tile URL, or null when the path does not match the strict per-kind
 * allow-list (no open proxying — unknown products, hosts, traversal, and
 * out-of-range tile coords are all rejected).
 */
export function buildUpstreamTileUrl(suffix: string): UpstreamTile | null {
  const parts = suffix.split("/").filter((p) => p.length > 0);
  if (parts.length < 2) return null;
  const [kind, ...rest] = parts;

  if (kind === "ridge") {
    // /api/tiles/ridge/{frame}/{z}/{x}/{y}.png — frame is a USCOMP mosaic
    // stamp, a site RIDGE latest-scan token, or a static IEM product.
    if (rest.length !== 4) return null;
    const [frame, ...zxyParts] = rest;
    const zxy = parseZxy(zxyParts.join("/"));
    if (!zxy) return null;
    if (RIDGE_FRAME_RE.test(frame)) {
      const timestamped = /^USCOMP-N0Q-\d{12}$/.test(frame);
      return { url: `${IEM_TILE}/ridge::${frame}/${zxy.z}/${zxy.x}/${zxy.y}.png`, kind, timestamped };
    }
    if (IEM_STATIC_RE.test(frame)) {
      return { url: `${IEM_TILE}/${frame}/${zxy.z}/${zxy.x}/${zxy.y}.png`, kind, timestamped: false };
    }
    return null;
  }

  if (kind === "sat") {
    // /api/tiles/sat/{product}[/{YYYYMMDD}/{HHMMSS}]/{z}/{x}/{y}.png
    const [product, ...tail] = rest;
    if (!SAT_PRODUCT_RE.test(product)) return null;
    let stamped = "";
    let zxyStr: string;
    if (tail.length === 3) {
      zxyStr = tail.join("/");
    } else if (tail.length === 5 && SAT_STAMP_RE.test(tail[0]) && SAT_HMS_RE.test(tail[1])) {
      stamped = `/${tail[0]}/${tail[1]}`;
      zxyStr = tail.slice(2).join("/");
    } else {
      return null;
    }
    const zxy = parseZxy(zxyStr);
    if (!zxy) return null;
    return {
      url: `${REALEARTH_TILE}/${product}${stamped}/${zxy.z}/${zxy.x}/${zxy.y}.png`,
      kind,
      timestamped: stamped.length > 0,
    };
  }

  if (kind === "glm") {
    // /api/tiles/glm/{z}/{x}/{y}.png — GOES-East GLM flash density, latest.
    if (rest.length !== 3) return null;
    const zxy = parseZxy(rest.join("/"));
    if (!zxy) return null;
    return { url: `${REALEARTH_TILE}/${GLM_PRODUCT_ID}/${zxy.z}/${zxy.x}/${zxy.y}.png`, kind, timestamped: false };
  }

  return null;
}

// ---------------------------------------------------------------- TTL policy

export interface TileTtl {
  /** max-age (seconds) sent to browsers/SW on this response. */
  serveMaxAgeSec: number;
  /** How long the SERVER keeps the entry (stale-servable on upstream error). */
  retainMs: number;
  /** Timestamped historical frame — append `immutable` to Cache-Control. */
  immutable: boolean;
}

export const TTL_404_SEC = 60;
export const TTL_CURRENT_DEFAULT_SEC = 300; // 5 min radar/sat current frames
export const TTL_IMMUTABLE_SERVE_SEC = 24 * 3600; // 24 h browser max-age
export const TTL_IMMUTABLE_RETAIN_MS = 7 * 24 * 3600 * 1000; // 7 d on disk
/** Stale-serve window beyond the fresh window for current frames. */
export const TTL_STALE_GRACE_MS = 30 * 60 * 1000;

/** Pull max-age seconds out of an upstream Cache-Control header. */
export function parseUpstreamMaxAge(cacheControl: string | null): number | null {
  if (!cacheControl) return null;
  const m = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(cacheControl);
  if (!m) return null;
  const sec = Number(m[1]);
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

/**
 * TTL policy (v11 Wave 2D):
 *  - 404 (any frame)            → 60 s (archive gaps are stable but cheap)
 *  - timestamped historical     → immutable: serve 24 h, retain 7 d (past
 *    frames never change once built — upstream max-age is ignored, the frame
 *    outlives it by days)
 *  - current frame              → upstream Cache-Control max-age when present
 *    (IEM sends 300), else 5 min; stale-servable for a 30 min grace window.
 */
export function tileTtlPolicy(opts: {
  status: number;
  timestamped: boolean;
  upstreamMaxAgeSec: number | null;
}): TileTtl {
  if (opts.status === 404) {
    return { serveMaxAgeSec: TTL_404_SEC, retainMs: TTL_404_SEC * 1000 + 5 * 60 * 1000, immutable: false };
  }
  if (opts.timestamped) {
    return { serveMaxAgeSec: TTL_IMMUTABLE_SERVE_SEC, retainMs: TTL_IMMUTABLE_RETAIN_MS, immutable: true };
  }
  const serve = opts.upstreamMaxAgeSec ?? TTL_CURRENT_DEFAULT_SEC;
  return { serveMaxAgeSec: serve, retainMs: serve * 1000 + TTL_STALE_GRACE_MS, immutable: false };
}

// --------------------------------------------------------------- tile store

export interface StoredTile {
  status: number;
  body: Uint8Array;
  contentType: string;
  storedAt: number;
  serveMaxAgeSec: number;
  retainUntil: number;
  immutable: boolean;
}

/** In-memory LRU size. ridgeWarmPlan runs ~2.5–3k tiles per pass (12 deep
 * frames + 3H/6H loop tiers), so the old 1500 cap thrashed every pass —
 * warm tiles evicted before any user arrived. 4000 covers a full warm pass
 * plus an interactive zoom burst (~40–60 tiles) with headroom. */
export const MEM_CAP = 4000;
export const DISK_CAP_BYTES = 2 * 1024 * 1024 * 1024; // ~2 GB
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 12_000;
/** Transient upstream 5xx/timeout/network errors get ONE immediate retry
 * before the stale/502 path — single-blip failures must never reach the
 * client as a 502 hole in the loop (v13 Wave 3G). */
export const UPSTREAM_ATTEMPTS = 2;
export const UPSTREAM_RETRY_DELAY_MS = 250;

interface DiskMeta {
  url: string;
  status: number;
  contentType: string;
  storedAt: number;
  serveMaxAgeSec: number;
  retainUntil: number;
  immutable: boolean;
  size: number;
}

export interface TileProxyOptions {
  /** Filesystem cache dir; null disables the disk tier. */
  dir?: string | null;
  memCap?: number;
  diskCapBytes?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Upstream attempts before stale/502 (default UPSTREAM_ATTEMPTS). */
  attempts?: number;
  /** Delay between attempts (default UPSTREAM_RETRY_DELAY_MS). */
  retryDelayMs?: number;
}

export function defaultTileCacheDir(): string {
  // ~/.cache survives restarts/redeploys (os.tmpdir() is wiped) so warm
  // tiles survive a restart.
  return process.env.TILE_CACHE_DIR || path.join(os.homedir(), ".cache", "updraft-tiles");
}

export interface TileProxy {
  /** Resolve a validated upstream tile: fresh cache → in-flight dedup →
   * upstream → stale fallback. Null = no tile and nothing stale (→ 502). */
  get(upstream: UpstreamTile): Promise<{ tile: StoredTile; via: "mem" | "disk" | "origin" | "stale" } | null>;
}

export function createTileProxy(opts: TileProxyOptions = {}): TileProxy {
  const now = opts.now ?? (() => Date.now());
  const fetchImpl = opts.fetchImpl ?? fetch;
  const memCap = opts.memCap ?? MEM_CAP;
  const diskCapBytes = opts.diskCapBytes ?? DISK_CAP_BYTES;
  const dir = opts.dir === null ? null : (opts.dir ?? defaultTileCacheDir());
  const attempts = Math.max(1, opts.attempts ?? UPSTREAM_ATTEMPTS);
  const retryDelayMs = opts.retryDelayMs ?? UPSTREAM_RETRY_DELAY_MS;

  // In-memory LRU (Map insertion order = recency; hits re-insert).
  const mem = new Map<string, StoredTile>();

  // Disk tier: sha256(url).{bin,json} + in-memory index rebuilt on boot.
  const diskIndex = new Map<string, { meta: DiskMeta; lastAccess: number }>();
  let diskBytes = 0;
  let diskReady = false;

  const fileOf = (key: string) => createHash("sha256").update(key).digest("hex");

  function diskInit(): void {
    if (diskReady || !dir) return;
    diskReady = true;
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith(".json")) continue;
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as DiskMeta;
          const bodyPath = path.join(dir, f.replace(/\.json$/, ".bin"));
          const size = fs.statSync(bodyPath).size;
          if (meta.retainUntil < now()) {
            fs.rmSync(path.join(dir, f), { force: true });
            fs.rmSync(bodyPath, { force: true });
            continue;
          }
          diskIndex.set(meta.url, { meta: { ...meta, size }, lastAccess: meta.storedAt });
          diskBytes += size;
        } catch {
          /* corrupt entry — ignore */
        }
      }
    } catch {
      /* disk tier unavailable — memory-only mode */
    }
  }

  function memGet(key: string): StoredTile | null {
    const hit = mem.get(key);
    if (!hit) return null;
    mem.delete(key);
    mem.set(key, hit);
    return hit;
  }

  function memPut(key: string, tile: StoredTile): void {
    mem.delete(key);
    mem.set(key, tile);
    while (mem.size > memCap) {
      const oldest = mem.keys().next().value;
      if (oldest === undefined) break;
      mem.delete(oldest);
    }
  }

  function diskGet(key: string): StoredTile | null {
    if (!dir) return null;
    diskInit();
    const entry = diskIndex.get(key);
    if (!entry) return null;
    if (entry.meta.retainUntil < now()) {
      diskEvict(key);
      return null;
    }
    try {
      const body = fs.readFileSync(path.join(dir, `${fileOf(key)}.bin`));
      entry.lastAccess = now();
      return {
        status: entry.meta.status,
        body: new Uint8Array(body),
        contentType: entry.meta.contentType,
        storedAt: entry.meta.storedAt,
        serveMaxAgeSec: entry.meta.serveMaxAgeSec,
        retainUntil: entry.meta.retainUntil,
        immutable: entry.meta.immutable,
      };
    } catch {
      diskEvict(key);
      return null;
    }
  }

  function diskEvict(key: string): void {
    const entry = diskIndex.get(key);
    if (!entry || !dir) return;
    diskIndex.delete(key);
    diskBytes -= entry.meta.size;
    const base = path.join(dir, fileOf(key));
    fs.rmSync(`${base}.bin`, { force: true });
    fs.rmSync(`${base}.json`, { force: true });
  }

  /** LRU sweep: expired entries first, then oldest-access until under cap. */
  function diskSweep(): void {
    if (!dir) return;
    const t = now();
    for (const [key, entry] of [...diskIndex]) {
      if (entry.meta.retainUntil < t) diskEvict(key);
    }
    if (diskBytes <= diskCapBytes) return;
    const byAccess = [...diskIndex.entries()].sort((a, b) => a[1].lastAccess - b[1].lastAccess);
    for (const [key] of byAccess) {
      if (diskBytes <= diskCapBytes * 0.9) break;
      diskEvict(key);
    }
  }

  function diskPut(key: string, tile: StoredTile): void {
    if (!dir || tile.body.byteLength > MAX_BODY_BYTES) return;
    diskInit();
    try {
      const base = path.join(dir, fileOf(key));
      const meta: DiskMeta = {
        url: key,
        status: tile.status,
        contentType: tile.contentType,
        storedAt: tile.storedAt,
        serveMaxAgeSec: tile.serveMaxAgeSec,
        retainUntil: tile.retainUntil,
        immutable: tile.immutable,
        size: tile.body.byteLength,
      };
      fs.writeFileSync(`${base}.bin`, tile.body);
      fs.writeFileSync(`${base}.json`, JSON.stringify(meta));
      const prev = diskIndex.get(key);
      if (prev) diskBytes -= prev.meta.size;
      diskIndex.set(key, { meta, lastAccess: now() });
      diskBytes += meta.size;
      diskSweep();
    } catch {
      /* disk write failure must never break the response path */
    }
  }

  const fresh = (tile: StoredTile): boolean => tile.storedAt + tile.serveMaxAgeSec * 1000 > now();

  const inflight = new Map<string, Promise<StoredTile | null>>();

  async function fetchOnce(upstream: UpstreamTile): Promise<StoredTile | null> {
    try {
      const res = await fetchImpl(upstream.url, {
        headers: { "User-Agent": USER_AGENT, Accept: "image/png,image/*" },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      // Only 200 tiles and 404 gaps are cacheable; 5xx/other fall through to
      // the retry/stale/502 path below.
      if (res.status !== 200 && res.status !== 404) return null;
      const body = new Uint8Array(await res.arrayBuffer());
      if (res.status === 200 && body.byteLength === 0) return null;
      const ttl = tileTtlPolicy({
        status: res.status,
        timestamped: upstream.timestamped,
        upstreamMaxAgeSec: parseUpstreamMaxAge(res.headers.get("cache-control")),
      });
      const tile: StoredTile = {
        status: res.status,
        body: res.status === 404 ? new Uint8Array(0) : body,
        contentType:
          res.status === 404 ? "image/png" : (res.headers.get("content-type") ?? "image/png"),
        storedAt: now(),
        serveMaxAgeSec: ttl.serveMaxAgeSec,
        retainUntil: now() + ttl.retainMs,
        immutable: ttl.immutable,
      };
      memPut(upstream.url, tile);
      diskPut(upstream.url, tile);
      return tile;
    } catch {
      return null; // timeout/abort/network — caller retries, then stale/502
    }
  }

  /** One immediate retry on transient failure: a single IEM blip on a
   * never-cached tile must not surface as a client 502 (v13 Wave 3G). */
  async function fetchUpstream(upstream: UpstreamTile): Promise<StoredTile | null> {
    for (let attempt = 1; ; attempt++) {
      const tile = await fetchOnce(upstream);
      if (tile || attempt >= attempts) return tile;
      await new Promise((r) => setTimeout(r, retryDelayMs));
    }
  }

  return {
    async get(upstream) {
      const key = upstream.url;
      const memHit = memGet(key);
      if (memHit && fresh(memHit)) return { tile: memHit, via: "mem" };
      const diskHit = diskGet(key);
      if (diskHit && fresh(diskHit)) {
        memPut(key, diskHit);
        return { tile: diskHit, via: "disk" };
      }
      const stale = memHit ?? diskHit;

      let p = inflight.get(key);
      if (!p) {
        p = fetchUpstream(upstream).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      const tile = await p;
      if (tile) return { tile, via: "origin" };
      if (stale) return { tile: stale, via: "stale" };
      return null;
    },
  };
}

// ------------------------------------------------- ridge background warmer
// v14 Wave 4 — "instant national map". IEM itself measured 2.9–3.9 s PER
// TILE right now, so a cold first visit painted the mosaic over 6+ seconds
// (and lost tiles to transient 5xx). The server can pay that cost ONCE in
// the background instead: keep the latest USCOMP frames' CONUS tiles hot
// through the proxy above. Timestamped frames are immutable-cached (24 h
// fresh / 7 d retained), so steady-state cost is ONE new frame (~124 tiles)
// per 5 min; every user then hits a warm mem/disk cache and the map paints
// in one burst.

export const CONUS_BBOX = { lonMin: -125, lonMax: -66, latMin: 24, latMax: 50 } as const;
/** Deep zooms for the two newest frames (interactive view + one step of
 * back-scrub), mid zooms for the older loop frames. TWELVE frames = the
 * full 1H loop (v14 Wave 4B — warming only 6 left the back half of the
 * loop cold: first playback stuttered through origin fetches). */
export const RIDGE_WARM_DEEP_ZOOMS = [3, 4, 5, 6] as const;
export const RIDGE_WARM_LOOP_ZOOMS = [4, 5] as const;
export const RIDGE_WARM_FRAMES = 12;
/** v14 Wave 7 speed: the 3H/6H loops play RIDGE tile playlists (there is no
 * WMS time dimension to frame-ify them), so their stamps must be warm too —
 * 3H = 18 frames @10-min stride, 6H = 24 frames @15-min stride (mirrors
 * computeRadarFrames in src/lib/map-utils.ts). Without this the back half of
 * a 3H/6H first play stuttered through cold origin fetches. 6H's extra
 * stamps warm at the coarsest loop zoom only — deepest span, lightest tier. */
export const RIDGE_WARM_3H = { frames: 18, strideMin: 10 } as const;
export const RIDGE_WARM_6H = { frames: 24, strideMin: 15 } as const;

/** Slippy x for a longitude at zoom z. */
export function lonToTileX(lon: number, z: number): number {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

/** Slippy y for a latitude at zoom z (Web Mercator, clamped to ±85.051°). */
export function latToTileY(lat: number, z: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const φ = (clamped * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(φ) + 1 / Math.cos(φ)) / Math.PI) / 2) * 2 ** z);
}

/** YYYYMMDDHHMM (UTC) stamps for the `count` newest COMPLETED 5-min mosaic
 * frames, newest first — same floor math as the client's computeRadarFrames,
 * including the floor−2 IEM build-lag guard (v14 Wave 4B): never warm (or
 * serve as "latest") a frame IEM has not had time to build — that window
 * used to surface as recurring upstream-5xx holes at the loop's edge. */
export function uscompWarmStamps(
  nowMs: number,
  count: number = RIDGE_WARM_FRAMES,
  strideMin = 5,
): string[] {
  const stepMs = 5 * 60 * 1000;
  const latest = Math.floor(nowMs / stepMs) * stepMs - 2 * stepMs;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(latest - i * strideMin * 60 * 1000);
    const y = d.getUTCFullYear();
    const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
    const da = String(d.getUTCDate()).padStart(2, "0");
    const h = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    out.push(`${y}${mo}${da}${h}${mi}`);
  }
  return out;
}

/** The warm plan: every upstream tile the warmer keeps hot this cycle.
 * 1H deep/loop tiers first (freshness-critical), then the 3H/6H playlist
 * stamps (deduped against what the 1H window already covers). */
export function ridgeWarmPlan(nowMs: number): UpstreamTile[] {
  const plan: UpstreamTile[] = [];
  const seen = new Set<string>(); // `${stamp}|${z}|${x}|${y}`

  const pushStamp = (stamp: string, zooms: readonly number[]) => {
    for (const z of zooms) {
      const x0 = lonToTileX(CONUS_BBOX.lonMin, z);
      const x1 = lonToTileX(CONUS_BBOX.lonMax, z);
      const y0 = latToTileY(CONUS_BBOX.latMax, z); // north = smaller y
      const y1 = latToTileY(CONUS_BBOX.latMin, z);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = `${stamp}|${z}|${x}|${y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          plan.push({
            url: `${IEM_TILE}/ridge::USCOMP-N0Q-${stamp}/${z}/${x}/${y}.png`,
            kind: "ridge",
            timestamped: true,
          });
        }
      }
    }
  };

  uscompWarmStamps(nowMs).forEach((stamp, i) => {
    pushStamp(stamp, i < 2 ? RIDGE_WARM_DEEP_ZOOMS : RIDGE_WARM_LOOP_ZOOMS);
  });
  // 3H playlist: full loop-zoom tier (it is the more-used extended span).
  for (const stamp of uscompWarmStamps(nowMs, RIDGE_WARM_3H.frames, RIDGE_WARM_3H.strideMin)) {
    pushStamp(stamp, RIDGE_WARM_LOOP_ZOOMS);
  }
  // 6H playlist: coarsest loop zoom only — lightest honest tier.
  for (const stamp of uscompWarmStamps(nowMs, RIDGE_WARM_6H.frames, RIDGE_WARM_6H.strideMin)) {
    pushStamp(stamp, [4]);
  }
  return plan;
}

export interface RidgeWarmerOptions {
  intervalMs?: number;
  concurrency?: number;
  now?: () => number;
}

export interface RidgeWarmer {
  stop(): void;
}

/** Keep the latest CONUS mosaic frames hot through the proxy. One pass on
 * start, then every intervalMs; a still-running pass is never overlapped.
 * All failures are swallowed — the warmer is best-effort background work
 * and the proxy's own retry/stale path remains the correctness net. */
export function startRidgeWarmer(proxy: TileProxy, opts: RidgeWarmerOptions = {}): RidgeWarmer {
  const intervalMs = opts.intervalMs ?? 60_000;
  const concurrency = Math.max(1, opts.concurrency ?? 6);
  const now = opts.now ?? (() => Date.now());
  let running = false;
  let stopped = false;

  async function pass(): Promise<void> {
    if (running || stopped) return;
    running = true;
    try {
      const plan = ridgeWarmPlan(now());
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < plan.length && !stopped) {
          const tile = plan[next++];
          try {
            await proxy.get(tile);
          } catch {
            /* best-effort */
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, plan.length) }, () => worker()));
    } finally {
      running = false;
    }
  }

  void pass();
  const timer = setInterval(() => {
    void pass();
  }, intervalMs);
  timer.unref?.();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

// ------------------------------------------------------------------- routes

/** Plain GET route. Register BEFORE the `/api/*` 404 catch-all in api/boot.ts. */
export function registerTileRoutes(
  app: Hono<{ Bindings: HttpBindings }>,
  proxy: TileProxy = createTileProxy(),
): void {
  app.get("/api/tiles/*", async (c) => {
    const suffix = c.req.path.replace(/^\/api\/tiles\//, "");
    const upstream = buildUpstreamTileUrl(suffix);
    if (!upstream) {
      return c.json({ error: "tile path not allowed" }, 400);
    }
    const resolved = await proxy.get(upstream);
    if (!resolved) {
      return c.json({ error: "upstream tile unavailable" }, 502);
    }
    const { tile, via } = resolved;
    const ageSec = Math.max(0, Math.floor((Date.now() - tile.storedAt) / 1000));
    const remaining = Math.max(0, tile.serveMaxAgeSec - ageSec);
    // Browsers + the SW tile cache re-use the entry for the REMAINING
    // fresh window (age-discounted) so a nearly-stale server entry never
    // chains into an over-stale client copy.
    const cacheControl = `public, max-age=${remaining}${tile.immutable ? ", immutable" : ""}`;
    // Weak ETag on real tiles: a revalidation of the same cached entry costs
    // a 304 instead of the full body (loop scrubs revalidate constantly).
    const etag = tile.status === 200 ? weakEtag(upstream.url, tile.storedAt) : null;
    if (etag && etagMatches(c.req.header("if-none-match"), etag)) {
      return new Response(null, {
        status: 304,
        headers: { etag, "cache-control": cacheControl, "access-control-allow-origin": "*" },
      });
    }
    return new Response(tile.status === 404 ? null : (tile.body as unknown as ConstructorParameters<typeof Response>[0]), {
      status: tile.status,
      headers: {
        "content-type": tile.contentType,
        "cache-control": cacheControl,
        "access-control-allow-origin": "*",
        "x-updraft-cache": via,
        ...(etag ? { etag } : {}),
        ...(via === "stale" ? { "x-updraft-stale": "1" } : {}),
      },
    });
  });
}
