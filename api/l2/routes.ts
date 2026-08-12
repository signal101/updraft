// Level-2 tile service — /api/l2 renders Updraft's OWN radar tiles from raw
// NEXRAD Level-2 volumes (the WeatherFront-parity engine). Wave 3B: every
// product (ref/vel/srv/sw/zdr/cc/kdp/phi), every decoded cut as a tilt,
// and REAL site loops from the TDS archive (last 12 volumes per site).
//
//   GET /api/l2/{site}/status
//       → { site, state, volume, time, cuts:[{cut,elevation,gateSpacing,
//          radialCount}], products:{ref:[1..12],…}, srv:{motion}, … }
//   GET /api/l2/{site}/frames?product=ref
//       → { site, cap, frames:[{ vol:"20260804_1826", time, ready }] }
//   GET /api/l2/{site}/{product}/{tilt}/{z}/{x}/{y}.png?vol=STAMP
//       (z 3-10; vol optional → latest ready frame)
//   GET /api/l2/{site}/{product}/{tilt}/disc.webp?vol=STAMP
//       (T2: ONE 2048² web-mercator WebP covering the site's max-range
//       disc — the single-image loop frame; quad derivable client-side
//       from site lat/lon + the 300 km cap, see src/lib/l2-disc.ts)
//
// Volume manager doctrine:
//  - First request for a site kicks a background catalog+download+decode
//    (~30-120 s cold on a slow TDS link). Requests NEVER hang open waiting:
//    while downloading we answer 202 + Retry-After: 5 and the client polls
//    /status before mounting the raster source.
//  - The LATEST volume ends up decoded with ALL moments (~48 MB, any
//    product/tilt instant) — but COLD loads paint PROGRESSIVELY (v14 Wave
//    4): REF+VEL first → site flips ready (~half the decode wait) → the
//    full dual-pol decode upgrades in the background seconds later (bytes
//    re-used from the disk volume cache / in-memory stash, never a second
//    download). Interactive registers run at HIGH pool priority so a cold
//    site never FIFO-queues behind another site's loop prefetch. The 11
//    loop back-frames decode with ONLY the active product's moments (~16
//    MB REF-only) — the RAM discipline that makes a 12-frame loop fit; raw
//    volume bytes are disk-cached so a product switch re-decodes (~2 s,
//    worker pool) instead of re-downloading (~60 s, now ~6x faster via the
//    parallel ranged pull in tds.ts). Measured on the KOHX fixture: full
//    decode 47.6 MB moments, REF-only 15.7 MB, decode 2.2 s (see wave
//    notes).
//  - Decode AND tile rendering run in a worker_threads engine pool
//    (decode-pool.ts): a cold tile render is 10–100 ms of CPU and a zoom
//    burst fires 20–40 of them — on the Hono thread that stalled every API.
//    Volumes are decoded into renderers INSIDE the workers (only small
//    metadata crosses back); the tile route below is fully async.
//  - Pixel→gate LUTs are shared across volumes of a site (grid-signature
//    keys, render.ts), so a 12-frame loop builds each tile LUT once.
//  - Poll TDS every 2.5 min per active site; a newer volume stamp swaps in
//    as the newest frame and the oldest frame evicts (FIFO, cap 12).
//  - Rendered tiles are immutable per (volume, product) → mem LRU + disk
//    cache and Cache-Control: immutable on the wire. Served tiles prewarm
//    the same tile on every other ready loop frame in the background, so
//    loop playback is mem-cache hits.
//  - Cold start: if the disk cache already holds volumes for a site, the
//    newest one is registered immediately (worker decode, no network) so
//    tiles flow within seconds of a restart; the normal poll then upgrades
//    to the true latest in the background.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { NEXRAD_SITES } from "../../src/lib/nexrad-sites";
import type { MomentName } from "./decoder";
import type { L2ProductId } from "./products";
import { L2_PRODUCTS, isL2Product } from "./products";
import { downloadVolume, findLatestVolumeFile, listVolumeFiles, stampToMs } from "./tds";
import type { FetchOptions, LatestFile } from "./tds";
import { etagMatches, weakEtag } from "../etag";
import { latToTileY, lonToTileX } from "../../src/lib/tile-prefetch";
import { createEnginePool, defaultEnginePoolSize } from "./decode-pool";
import type { EnginePool, L2VolumeMeta } from "./decode-pool";
import { TILE_MIME } from "./render";
import { createStormMotionCache } from "./srv";
import type { RaobSoundingFn, StormMotion } from "./srv";

// --------------------------------------------------------------- validation

const SITE_RE = /^[KPTH][A-Z0-9]{3}$/;
const SITE_BY_ID = new Map(NEXRAD_SITES.map((s) => [s.id4, s]));
const MIN_Z = 3;
const MAX_Z = 10;
const MAX_TILT = 20;
const VOL_RE = /^\d{8}_\d{4}$/;

export interface L2TileRequest {
  site: string;
  product: L2ProductId;
  tilt: number;
  z: number;
  x: number;
  y: number;
  /** Pinned volume stamp (loop frames); undefined → latest ready frame. */
  vol?: string;
}

/** Validate route params for /api/l2/{site}/{product}/{tilt}/{z}/{x}/{y}.png
 * (+ optional ?vol=YYYYMMDD_HHMM). Null → 404. */
export function parseL2TileRequest(
  params: {
    site?: string;
    product?: string;
    tilt?: string;
    z?: string;
    x?: string;
    y?: string;
  },
  query: { vol?: string } = {},
): L2TileRequest | null {
  const site = (params.site ?? "").toUpperCase();
  if (!SITE_RE.test(site) || !SITE_BY_ID.has(site)) return null;
  const product = (params.product ?? "").toLowerCase();
  if (!isL2Product(product)) return null;
  const tilt = Number(params.tilt);
  const z = Number(params.z);
  const x = Number(params.x);
  // Hono captures the whole final segment — the ".png" suffix rides on :y.
  const ym = /^(\d{1,7})\.png$/.exec(params.y ?? "");
  if (!ym) return null;
  const y = Number(ym[1]);
  if (!Number.isInteger(tilt) || tilt < 1 || tilt > MAX_TILT) return null;
  if (!Number.isInteger(z) || z < MIN_Z || z > MAX_Z) return null;
  const size = 2 ** z;
  if (!Number.isInteger(x) || x < 0 || x >= size) return null;
  if (!Number.isInteger(y) || y < 0 || y >= size) return null;
  const vol = query.vol;
  if (vol !== undefined && !VOL_RE.test(vol)) return null;
  return { site, product, tilt, z, x, y, vol };
}

export interface L2DiscRequest {
  site: string;
  product: L2ProductId;
  tilt: number;
  /** Pinned volume stamp (loop frames); undefined → latest ready frame. */
  vol?: string;
}

/** T2: validate params for /api/l2/{site}/{product}/{tilt}/disc.webp
 * (+ optional ?vol=YYYYMMDD_HHMM) — the single-image loop frame. Null → 404. */
export function parseL2DiscRequest(
  params: { site?: string; product?: string; tilt?: string },
  query: { vol?: string } = {},
): L2DiscRequest | null {
  const site = (params.site ?? "").toUpperCase();
  if (!SITE_RE.test(site) || !SITE_BY_ID.has(site)) return null;
  const product = (params.product ?? "").toLowerCase();
  if (!isL2Product(product)) return null;
  const tilt = Number(params.tilt);
  if (!Number.isInteger(tilt) || tilt < 1 || tilt > MAX_TILT) return null;
  const vol = query.vol;
  if (vol !== undefined && !VOL_RE.test(vol)) return null;
  return { site, product, tilt, vol };
}

// ------------------------------------------------------------------ manager

export const L2_MAX_SITES = 3;
export const L2_LOOP_FRAMES = 12;
export const L2_POLL_MS = 150_000; // 2.5 min
/** Keep-warm list (v14 Wave 5): the N most-recently-viewed sites keep
 * tracking the LATEST volume even after they LRU-evict from the decoded
 * set — background bytes-only downloads (no decode, no steady RAM), so a
 * return visit seeds from the disk cache in seconds instead of re-pulling
 * 6–9 MB through the throttled TDS pipe in the foreground ("every site
 * takes minutes, every time"). NEXRAD scans every 4–10 min, so without
 * this EVERY return visit had a fresh volume to pull at ~40 KB/s. */
export const L2_KEEP_WARM_SITES = 8;
/** Progressive first paint (v14 Wave 4): a cold site flips ready after
 * decoding JUST these moments (the two products users open first — reflect-
 * ivity + velocity), roughly HALVING time-to-first-tile; the remaining
 * dual-pol moments decode in a background upgrade moments later. */
export const L2_FIRST_PAINT_MOMENTS: readonly MomentName[] = ["REF", "VEL"];
/** Delay before the background all-moments upgrade (lets the first-paint
 * tile burst render before the pool spends CPU on the full decode). */
export const L2_FIRST_PAINT_UPGRADE_MS = 8_000;
const ERROR_RETRY_MS = 60_000;
const MEM_TILE_CAP = 800;
const DISK_TILE_CAP_BYTES = 256 * 1024 * 1024;
const DISK_VOLUME_CAP = 48; // ~48 × 7 MB ≈ 330 MB of raw volumes on disk

export type L2SiteState = "downloading" | "ready" | "error";

export interface L2CutInfo {
  cut: number;
  elevation: number;
  gateSpacing: number;
  radialCount: number;
}

export interface L2SiteStatus {
  site: string;
  state: L2SiteState;
  downloading: boolean;
  /** Volume filename on TDS (null until first successful load). */
  volume: string | null;
  /** Volume coverage time ISO (null until ready). */
  time: string | null;
  /** Decoded cuts of the latest volume (tilt selector metadata). */
  cuts: L2CutInfo[] | null;
  /** Cut numbers available per product on the latest volume. */
  products: Partial<Record<L2ProductId, number[]>> | null;
  radials: number | null;
  /** SRV storm motion actually in use; null → SRV is raw velocity. */
  srv: { motion: { dir: number; spdKt: number } | null } | null;
  error: string | null;
}

export interface L2FrameInfo {
  vol: string;
  time: string;
  /** Decoded (with the requested product's moments) and serving tiles. */
  ready: boolean;
}

interface FrameEntry {
  stamp: string;
  filename: string;
  urlPath: string;
  /** Volume metadata (the decoded volume + renderer live in the pool
   * worker, pinned by (site|stamp)). */
  meta: L2VolumeMeta | null;
  /** Moments this frame's decode carries; null = all moments. */
  moments: readonly MomentName[] | null;
  ready: boolean;
  error: string | null;
}

interface SiteEntry {
  site: string;
  state: L2SiteState;
  /** Ascending-stamp frame map; the last entry is the latest volume. */
  frames: Map<string, FrameEntry>;
  error: string | null;
  lastUsed: number;
  lastAttempt: number;
  inflight: Promise<void> | null;
  prefetching: boolean;
  /** Product the loop back-frames are decoded for (from tile traffic). */
  activeProduct: L2ProductId;
  /** Storm motion used by the current renderers (SRV honesty). */
  motion: StormMotion | null;
  /** Recently served distinct tiles (prewarm working set, LRU-capped). */
  recentTiles: Map<string, { product: L2ProductId; tilt: number; z: number; x: number; y: number }>;
  /** Pending background all-moments upgrade timer (progressive first paint). */
  upgradeTimer: ReturnType<typeof setTimeout> | null;
  /** Raw bytes of a moment-filtered decode of the NEWEST frame, kept briefly
   * so the imminent all-moments upgrade needs no re-download when the disk
   * volume cache is off (memory-only mode). Null after the upgrade lands. */
  upgradeBytes: { stamp: string; bytes: Uint8Array } | null;
}

export type L2TileResult =
  | { kind: "ok"; png: Buffer; volumeStamp: string }
  | { kind: "downloading" }
  | { kind: "unavailable"; error: string }
  | { kind: "notfound" };

export interface L2ManagerOptions extends FetchOptions {
  maxSites?: number;
  pollMs?: number;
  /** Loop frames kept per active site (default 12). */
  loopFrames?: number;
  /** false disables the background poll interval (tests). Default true. */
  autoPoll?: boolean;
  /** false disables the loop prefetch (tests). Default true. */
  autoPrefetch?: boolean;
  tileCacheDir?: string | null;
  enginePool?: EnginePool;
  enginePoolSize?: number;
  /** false disables loop-tile prewarm (tests). Default follows autoPrefetch. */
  autoPrewarm?: boolean;
  /** Delay before the background all-moments upgrade of a progressive first
   * paint (default L2_FIRST_PAINT_UPGRADE_MS; tests pass 0). */
  firstPaintUpgradeMs?: number;
  /** Test hook for the SRV storm-motion sounding path (observed RAOB). */
  soundingFn?: RaobSoundingFn;
}

export interface L2Manager {
  status(site: string): L2SiteStatus;
  frames(site: string, product?: L2ProductId): { site: string; cap: number; frames: L2FrameInfo[] };
  /** Kick a background load if the site is cold or retryable-errored. */
  ensure(site: string): void;
  tile(req: L2TileRequest): Promise<L2TileResult>;
  /** T2: one full-disc 2048² WebP per (site, volume, product, tilt) — the
   * single-image loop frame (same cache infrastructure, `…|disc` key). */
  disc(req: L2DiscRequest): Promise<L2TileResult>;
  stop(): void;
}

export function defaultL2TileCacheDir(): string {
  // ~/.cache survives restarts/redeploys (os.tmpdir() is wiped) — a restart
  // must not re-download 12 volumes from a slow upstream.
  return process.env.L2_TILE_CACHE_DIR || path.join(os.homedir(), ".cache", "updraft-l2");
}

function cutInfo(meta: L2VolumeMeta): L2CutInfo[] {
  return meta.cuts.map((c) => ({
    cut: c.cut,
    elevation: Math.round(c.elevationAngle * 100) / 100,
    gateSpacing: c.gateSpacing,
    radialCount: c.radialCount,
  }));
}

function productCuts(meta: L2VolumeMeta): Partial<Record<L2ProductId, number[]>> {
  const out: Partial<Record<L2ProductId, number[]>> = {};
  for (const [id, spec] of Object.entries(L2_PRODUCTS) as Array<[L2ProductId, (typeof L2_PRODUCTS)[L2ProductId]]>) {
    const cuts = meta.cuts
      .filter((c) => spec.moments.every((m) => c.moments.includes(m)))
      .map((c) => c.cut);
    if (cuts.length > 0) out[id] = cuts;
  }
  return out;
}

export function createL2Manager(opts: L2ManagerOptions = {}): L2Manager {
  const now = opts.now ?? (() => Date.now());
  const fetchOpts: FetchOptions = { fetchImpl: opts.fetchImpl, now: opts.now };
  const maxSites = opts.maxSites ?? L2_MAX_SITES;
  const loopFrames = opts.loopFrames ?? L2_LOOP_FRAMES;
  const pollMs = opts.pollMs ?? L2_POLL_MS;
  const cacheDir = opts.tileCacheDir === null ? null : (opts.tileCacheDir ?? defaultL2TileCacheDir());
  // v14 Wave 8: pool size from available parallelism (min 2, max 4) — two
  // active sites × 12-frame loops thrashed the old fixed 2-lane pool.
  const poolSize = opts.enginePoolSize ?? defaultEnginePoolSize();
  const pool = opts.enginePool ?? createEnginePool({ size: poolSize });
  const motionCache = createStormMotionCache({ soundingFn: opts.soundingFn, now: opts.now });
  const prewarmEnabled = opts.autoPrewarm ?? opts.autoPrefetch ?? true;
  const firstPaintUpgradeMs = opts.firstPaintUpgradeMs ?? L2_FIRST_PAINT_UPGRADE_MS;

  const entries = new Map<string, SiteEntry>();
  /** v14 Wave 5 keep-warm list: site → last-used ms, LRU-capped. */
  const keepWarm = new Map<string, number>();
  let keepWarmBusy = false;
  function markKeepWarm(site: string): void {
    keepWarm.delete(site);
    keepWarm.set(site, now());
    while (keepWarm.size > L2_KEEP_WARM_SITES) {
      const oldest = keepWarm.keys().next().value;
      if (oldest === undefined) break;
      keepWarm.delete(oldest);
    }
  }
  /** Newest volume stamp for `site` in the disk cache, if any. */
  function newestDiskStamp(site: string): string | null {
    if (!cacheDir) return null;
    diskInit();
    let best: string | null = null;
    try {
      const re = new RegExp(`^${site}_(\\d{8}_\\d{4})\\.ar2v$`);
      for (const f of fs.readdirSync(path.join(cacheDir, "vol"))) {
        const m = re.exec(f);
        if (m && (best === null || m[1] > best)) best = m[1];
      }
    } catch {
      /* vol dir absent yet */
    }
    return best;
  }
  // Tile cache key: `${site}|${volumeTime}|${product}|${tilt}|${z}/${x}/${y}`.
  const memTiles = new Map<string, Buffer>();
  const diskIndex = new Map<string, { size: number; lastAccess: number }>();
  let diskBytes = 0;
  let diskReady = false;

  const diskFile = (key: string) =>
    path.join(cacheDir ?? "", `${createHash("sha256").update(key).digest("hex")}.webp`);
  const volumeFile = (site: string, stamp: string) =>
    path.join(cacheDir ?? "", "vol", `${site}_${stamp}.ar2v`);

  function diskInit(): void {
    if (diskReady || !cacheDir) return;
    diskReady = true;
    try {
      fs.mkdirSync(path.join(cacheDir, "vol"), { recursive: true });
      for (const f of fs.readdirSync(cacheDir)) {
        if (!f.endsWith(".webp")) continue;
        try {
          const st = fs.statSync(path.join(cacheDir, f));
          diskIndex.set(f, { size: st.size, lastAccess: st.mtimeMs });
          diskBytes += st.size;
        } catch {
          /* ignore */
        }
      }
      sweepVolumes();
    } catch {
      /* memory-only mode */
    }
  }

  /** Cap the raw-volume disk cache (FIFO by mtime). */
  function sweepVolumes(): void {
    if (!cacheDir) return;
    try {
      const dir = path.join(cacheDir, "vol");
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".ar2v"))
        .map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => a.m - b.m);
      while (files.length > DISK_VOLUME_CAP) {
        const victim = files.shift()!;
        fs.rmSync(path.join(dir, victim.f), { force: true });
      }
    } catch {
      /* ignore */
    }
  }

  function diskSweep(): void {
    if (!cacheDir || diskBytes <= DISK_TILE_CAP_BYTES) return;
    const byAccess = [...diskIndex.entries()].sort((a, b) => a[1].lastAccess - b[1].lastAccess);
    for (const [f] of byAccess) {
      if (diskBytes <= DISK_TILE_CAP_BYTES * 0.9) break;
      try {
        fs.rmSync(path.join(cacheDir, f), { force: true });
      } catch {
        /* ignore */
      }
      diskBytes -= diskIndex.get(f)?.size ?? 0;
      diskIndex.delete(f);
    }
  }

  function diskGet(key: string): Buffer | null {
    if (!cacheDir) return null;
    diskInit();
    const f = `${createHash("sha256").update(key).digest("hex")}.webp`;
    if (!diskIndex.has(f)) return null;
    try {
      const body = fs.readFileSync(path.join(cacheDir, f));
      const e = diskIndex.get(f)!;
      e.lastAccess = now();
      return body;
    } catch {
      diskIndex.delete(f);
      return null;
    }
  }

  function diskPut(key: string, png: Buffer): void {
    if (!cacheDir) return;
    diskInit();
    try {
      const file = diskFile(key);
      fs.writeFileSync(file, png);
      const base = path.basename(file);
      diskBytes -= diskIndex.get(base)?.size ?? 0;
      diskIndex.set(base, { size: png.length, lastAccess: now() });
      diskBytes += png.length;
      diskSweep();
    } catch {
      /* disk write failure must never break the response path */
    }
  }

  /** Persist raw volume bytes (immutable per stamp) for later re-decodes. */
  function volumePut(site: string, stamp: string, bytes: Uint8Array): void {
    if (!cacheDir) return;
    diskInit();
    try {
      fs.writeFileSync(volumeFile(site, stamp), bytes);
      sweepVolumes();
    } catch {
      /* memory-only mode: re-decode would need a re-download */
    }
  }

  function volumeGet(site: string, stamp: string): Uint8Array | null {
    if (!cacheDir) return null;
    diskInit();
    try {
      return new Uint8Array(fs.readFileSync(volumeFile(site, stamp)));
    } catch {
      return null;
    }
  }

  function memGet(key: string): Buffer | null {
    const hit = memTiles.get(key);
    if (hit) {
      memTiles.delete(key);
      memTiles.set(key, hit);
    }
    return hit ?? null;
  }

  function memPut(key: string, png: Buffer): void {
    memTiles.delete(key);
    memTiles.set(key, png);
    while (memTiles.size > MEM_TILE_CAP) {
      const oldest = memTiles.keys().next().value;
      if (oldest === undefined) break;
      memTiles.delete(oldest);
    }
  }

  // ------------------------------------------------------------ frame loads

  function latestFrame(entry: SiteEntry): FrameEntry | null {
    // Max by STAMP, never insertion order — with disk seeding + parallel
    // prefetch, older loop frames register after the newest and must not
    // hijack "latest" (status + vol-less tile requests).
    let best: FrameEntry | null = null;
    for (const f of entry.frames.values()) {
      if (!best || f.stamp > best.stamp) best = f;
    }
    return best;
  }

  async function stormMotion(site: string): Promise<StormMotion | null> {
    const geo = SITE_BY_ID.get(site)!;
    return motionCache.get(site, geo.lat, geo.lon);
  }

  /** Download (or disk-read) + register one volume file into a frame — the
   * decode and renderer build happen INSIDE an engine-pool worker, only
   * small metadata crosses back. `moments` null → all moments (the latest
   * volume); otherwise the active product's deps. */
  async function loadFrame(
    entry: SiteEntry,
    file: LatestFile,
    moments: readonly MomentName[] | null,
    loadOpts: { priority?: "high" } = {},
  ): Promise<FrameEntry> {
    const existing = entry.frames.get(file.stamp);
    // Coverage: an all-moments frame covers everything; a moment-filtered
    // frame covers only SUBSET requests. A null (all-moments) request is
    // NEVER covered by a filtered frame — that path is the upgrade, and a
    // `moments === null → covered` disjunct here used to silently no-op it.
    const covered =
      existing?.meta != null &&
      (existing.moments === null ||
        (moments !== null && moments.every((m) => existing.moments!.includes(m))));
    if (existing && covered && existing.ready) return existing;

    // Merge: keep every moment we already decoded plus the new request.
    const merged: readonly MomentName[] | null =
      moments === null || existing?.moments == null
        ? moments === null || existing?.moments === null
          ? null
          : moments
        : [...new Set([...existing.moments, ...moments])];

    // Kick the storm-motion sounding CONCURRENTLY with the volume download
    // (v14 Wave 4): its upstream chain is internally bounded (~15 s) but
    // that latency used to stack AFTER a 60-300 s download, delaying first
    // paint for no reason.
    const motionP = entry.motion ? Promise.resolve(entry.motion) : stormMotion(entry.site);
    let bytes = volumeGet(entry.site, file.stamp);
    if (!bytes && entry.upgradeBytes?.stamp === file.stamp) {
      // Progressive first paint: the moment-filtered decode of THIS newest
      // frame stashed its bytes — the all-moments upgrade re-uses them (the
      // disk volume cache is off in memory-only mode).
      bytes = entry.upgradeBytes.bytes;
    }
    if (!bytes) {
      bytes = await downloadVolume(file.urlPath, fetchOpts);
      volumePut(entry.site, file.stamp, bytes);
    }
    const motion = await motionP;
    entry.motion = motion;
    const geo = SITE_BY_ID.get(entry.site)!;
    const meta = await pool.register({
      site: entry.site,
      stamp: file.stamp,
      lon: geo.lon,
      lat: geo.lat,
      motion,
      bytes,
      moments: merged ?? undefined,
      // v14 Wave 4: NEVER replicate. A broadcast used to duplicate the full
      // all-moments decode (5-15 s CPU + ~48 MB renderer) on EVERY worker
      // each poll cycle; warm tile renders are ~6 ms, so one pinned worker
      // serves zoom bursts fine at half the CPU and RAM.
      replicate: false,
      priority: loadOpts.priority,
    });
    const frame: FrameEntry = {
      stamp: file.stamp,
      filename: file.filename,
      urlPath: file.urlPath,
      meta,
      moments: merged,
      ready: true,
      error: null,
    };
    entry.frames.set(file.stamp, frame);
    if (merged === null) {
      // Full decode landed — the upgrade stash for this stamp is spent.
      if (entry.upgradeBytes?.stamp === file.stamp) entry.upgradeBytes = null;
    } else if (latestFrame(entry)?.stamp === file.stamp) {
      // Moment-filtered decode of the NEWEST frame (the progressive first
      // paint): keep the bytes for the imminent all-moments upgrade.
      entry.upgradeBytes = { stamp: file.stamp, bytes };
    }
    if (latestFrame(entry)?.stamp === file.stamp) {
      // v14 Wave 8: newest volume decoded → low-priority pre-render of the
      // z3–z5 pyramid (~21 tiles) for ref+vel tilt 1, so the first viewport
      // and the loop's newest frame hit warm caches. Best-effort, bounded
      // by the prewarm queue; dedup makes repeat polls cheap.
      prewarmNewestPyramid(entry, frame);
    }
    // Oldest-stamp eviction (never evict the latest frame). Insertion order
    // is NOT stamp order once seeding + parallel prefetch register frames
    // out of order — evict by min stamp.
    while (entry.frames.size > loopFrames) {
      let oldest: string | undefined;
      for (const stamp of entry.frames.keys()) {
        if (oldest === undefined || stamp < oldest) oldest = stamp;
      }
      if (oldest === undefined) break;
      const last = latestFrame(entry);
      if (last && oldest === last.stamp) break;
      entry.frames.delete(oldest);
    }
    return frame;
  }

  /** Cold-start disk seeding: when the volume disk cache already holds
   * `${site}_*.ar2v` files (a restart with a warm ~/.cache), register the
   * NEWEST one immediately — a ~2 s worker decode with NO network — so tiles
   * flow within seconds. The normal poll (loadLatest) then upgrades to the
   * true latest in the background. */
  function seedFromDisk(entry: SiteEntry): void {
    if (!cacheDir) return;
    diskInit();
    let best: string | null = null;
    try {
      const re = new RegExp(`^${entry.site}_(\\d{8}_\\d{4})\\.ar2v$`);
      for (const f of fs.readdirSync(path.join(cacheDir, "vol"))) {
        const m = re.exec(f);
        if (m && (best === null || m[1] > best)) best = m[1];
      }
    } catch {
      return;
    }
    if (!best || entry.frames.has(best)) return;
    const stamp = best;
    void loadFrame(
      entry,
      { stamp, filename: `Level2_${entry.site}_${stamp}.ar2v`, urlPath: "" },
      null,
    )
      .then(() => {
        // Serve the seeded volume immediately; loadLatest may still be
        // cataloguing — don't let a slow network hold back tiles.
        if (entry.state !== "ready") entry.state = "ready";
        entry.error = null;
      })
      .catch(() => {
        /* seed failure is harmless — the network path carries on */
      });
  }

  /** Background all-moments upgrade of a progressive first paint (v14 Wave
   * 4): the site flipped ready on REF+VEL; moments later the full dual-pol
   * decode replaces it (bytes come from the disk volume cache or the
   * in-memory upgrade stash — never a second download), then the loop
   * prefetch kicks (it is gated on the full decode — see prefetchLoop). */
  function scheduleUpgrade(entry: SiteEntry, file: LatestFile): void {
    // Reschedule (never stack): a newer volume's phase-1 supersedes any
    // pending upgrade of an older stamp — the timer below revalidates the
    // stamp before spending decode CPU.
    if (entry.upgradeTimer) clearTimeout(entry.upgradeTimer);
    entry.upgradeTimer = setTimeout(() => {
      entry.upgradeTimer = null;
      if (!entries.has(entry.site)) return; // evicted while waiting
      const cur = latestFrame(entry);
      if (!cur || cur.stamp !== file.stamp || cur.moments === null) return;
      void loadFrame(entry, file, null, { priority: "high" })
        .then(() => {
          if (opts.autoPrefetch !== false && entries.has(entry.site)) {
            void prefetchLoop(entry);
          }
        })
        .catch(() => {
          // Upgrade failure is survivable — the first-paint moments keep
          // serving and the next poll cycle retries the full decode.
        });
    }, firstPaintUpgradeMs);
    entry.upgradeTimer.unref?.();
  }

  async function loadLatest(entry: SiteEntry): Promise<void> {
    // A disk-seeded frame keeps serving while the catalog fetch runs — only
    // a truly cold site reports "downloading".
    if (!latestFrame(entry)?.meta) entry.state = "downloading";
    entry.lastAttempt = now();
    entry.error = null;
    try {
      const latest = await findLatestVolumeFile(entry.site, fetchOpts);
      if (!latest) throw new Error("no volume files in TDS catalog");
      const cur = latestFrame(entry);
      // Same-stamp shortcut ONLY when the decode carries ALL moments — a
      // moment-filtered loop-prefetch decode (e.g. VEL-only) of the latest
      // volume must still be upgraded, otherwise every poll cycle leaves the
      // newest volume stuck on the active product's moments and every other
      // product pays a 202 re-decode on each new scan.
      if (cur && cur.stamp === latest.stamp && cur.meta && cur.ready && cur.moments === null) {
        entry.state = "ready";
        return;
      }
      if (cur && cur.stamp === latest.stamp && cur.meta && cur.ready) {
        // Progressive phase-1 already painted this volume — go straight to
        // the full-moments upgrade (no second first-paint decode).
        await loadFrame(entry, latest, null, { priority: "high" });
        entry.state = "ready";
        entry.error = null;
        return;
      }
      // NEW VOLUME (or cold site): PROGRESSIVE FIRST PAINT — decode just
      // REF+VEL and flip ready (~half the decode wait), then upgrade to all
      // moments in the background. The register runs at HIGH priority so it
      // jumps the shared-pool prefetch queue (v14 Wave 4).
      await loadFrame(entry, latest, L2_FIRST_PAINT_MOMENTS, { priority: "high" });
      entry.state = "ready";
      entry.error = null;
      scheduleUpgrade(entry, latest);
    } catch (err) {
      // Keep serving previous frames when we have any; only go full-error
      // on a cold site with nothing decoded.
      entry.error = err instanceof Error ? err.message : String(err);
      entry.state = latestFrame(entry)?.meta ? "ready" : "error";
    }
  }

  /** Background loop prefetch: last N-1 archive volumes for the ACTIVE
   * product, decoded moment-filtered (RAM discipline) via the worker pool.
   * Newest-first (the frames a user scrubs to first land first) with three
   * concurrent downloads — a sequential oldest-first pass left the loop
   * unwarmed for minutes. */
  async function prefetchLoop(entry: SiteEntry): Promise<void> {
    if (entry.prefetching) return;
    // v14 Wave 4: never compete with an unfinished latest-volume load. A
    // moment-filtered latest frame means the progressive first paint is up
    // but the all-moments upgrade is still pending — the upgrade re-kicks
    // this loop when it lands, so waiting costs nothing.
    const cur = latestFrame(entry);
    if (!cur?.meta || !cur.ready || cur.moments !== null) return;
    entry.prefetching = true;
    try {
      const files = await listVolumeFiles(entry.site, fetchOpts);
      const wanted = files.slice(-loopFrames).reverse(); // newest first
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < wanted.length) {
          if (!entries.has(entry.site)) return; // evicted mid-prefetch
          const file = wanted[next++];
          const moments = L2_PRODUCTS[entry.activeProduct].moments;
          const frame = entry.frames.get(file.stamp);
          const covered =
            frame?.ready === true &&
            frame.meta != null &&
            (frame.moments === null || moments.every((m) => frame.moments!.includes(m)));
          if (covered) continue;
          try {
            await loadFrame(entry, file, moments);
          } catch {
            // One archive gap must not stall the loop — frame stays unready
            // and the client chip reports it honestly.
          }
        }
      };
      const PREFETCH_CONCURRENCY = 3;
      await Promise.all(
        Array.from({ length: Math.min(PREFETCH_CONCURRENCY, wanted.length) }, () => worker()),
      );
    } catch {
      // catalog hiccup — the next poll retries
    } finally {
      entry.prefetching = false;
    }
  }

  function evictIfOverCap(): void {
    const ready = [...entries.values()].sort((a, b) => a.lastUsed - b.lastUsed);
    while (entries.size > maxSites && ready.length > 0) {
      const victim = ready.shift()!;
      if (victim.inflight && victim.state === "downloading") continue;
      if (victim.upgradeTimer) clearTimeout(victim.upgradeTimer);
      entries.delete(victim.site);
    }
  }

  // ------------------------------------------------- loop-tile prewarm
  // After a tile is served, background-render the SAME tile on every other
  // ready frame of that site (bounded queue, skip already-cached) — loop
  // playback then hits the mem cache instead of paying cold renders.

  const PREWARM_RECENT_CAP = 64; // distinct tiles tracked per site
  const PREWARM_QUEUE_CAP = 128; // pending tasks globally
  // Match the engine pool (v14 Wave 8): prewarm renders route to the same
  // pinned lanes, so a bigger pool can absorb more background warming.
  const PREWARM_CONCURRENCY = Math.max(2, Math.min(4, poolSize));
  const prewarmQueue: Array<() => Promise<void>> = [];
  const prewarmPending = new Set<string>();
  let prewarmActive = 0;

  function pumpPrewarm(): void {
    while (prewarmActive < PREWARM_CONCURRENCY && prewarmQueue.length > 0) {
      const task = prewarmQueue.shift()!;
      prewarmActive++;
      void task().finally(() => {
        prewarmActive--;
        pumpPrewarm();
      });
    }
  }

  function rememberTile(
    entry: SiteEntry,
    t: { product: L2ProductId; tilt: number; z: number; x: number; y: number },
  ): void {
    const key = `${t.product}|${t.tilt}|${t.z}/${t.x}/${t.y}`;
    entry.recentTiles.delete(key);
    entry.recentTiles.set(key, t);
    while (entry.recentTiles.size > PREWARM_RECENT_CAP) {
      const oldest = entry.recentTiles.keys().next().value;
      if (oldest === undefined) break;
      entry.recentTiles.delete(oldest);
    }
  }

  /** Enqueue one best-effort background render through the bounded prewarm
   * queue (dedup'd against the mem/disk caches and the pending set). */
  function enqueuePrewarmRender(req: {
    site: string;
    stamp: string;
    product: L2ProductId;
    tilt: number;
    z: number;
    x: number;
    y: number;
    /** T2: true → prewarm the single-image disc frame (`…|disc` key). */
    disc?: boolean;
  }): void {
    const key = req.disc
      ? `${req.site}|${req.stamp}|${req.product}|${req.tilt}|disc`
      : `${req.site}|${req.stamp}|${req.product}|${req.tilt}|${req.z}/${req.x}/${req.y}`;
    if (memTiles.has(key) || prewarmPending.has(key)) return;
    if (cacheDir && diskIndex.has(`${createHash("sha256").update(key).digest("hex")}.webp`)) return;
    if (prewarmQueue.length >= PREWARM_QUEUE_CAP) return;
    prewarmPending.add(key);
    prewarmQueue.push(async () => {
      try {
        const out = await pool.render(req);
        if (out.kind === "ok" && out.png) {
          memPut(key, out.png);
          diskPut(key, out.png);
        }
      } catch {
        /* prewarm is best-effort */
      } finally {
        prewarmPending.delete(key);
      }
    });
  }

  /** Enqueue renders of the served tile on every OTHER ready frame whose
   * decode covers the product. */
  function prewarmLoopTiles(entry: SiteEntry, servedStamp: string): void {
    if (!prewarmEnabled) return;
    for (const t of entry.recentTiles.values()) {
      const deps = L2_PRODUCTS[t.product].moments;
      for (const frame of entry.frames.values()) {
        if (frame.stamp === servedStamp || !frame.ready || !frame.meta) continue;
        const covered = frame.moments === null || deps.every((m) => frame.moments!.includes(m));
        if (!covered) continue;
        enqueuePrewarmRender({ site: entry.site, stamp: frame.stamp, ...t });
      }
    }
    pumpPrewarm();
  }

  /** T2: after a disc frame is served, background-render the SAME disc on
   * every other ready loop frame whose decode covers the product — loop
   * playback then hits the mem cache instead of paying cold 2048² renders. */
  function prewarmLoopDiscs(entry: SiteEntry, servedStamp: string, product: L2ProductId, tilt: number): void {
    if (!prewarmEnabled) return;
    const deps = L2_PRODUCTS[product].moments;
    for (const frame of entry.frames.values()) {
      if (frame.stamp === servedStamp || !frame.ready || !frame.meta) continue;
      const covered = frame.moments === null || deps.every((m) => frame.moments!.includes(m));
      if (!covered) continue;
      enqueuePrewarmRender({ site: entry.site, stamp: frame.stamp, product, tilt, z: 0, x: 0, y: 0, disc: true });
    }
    pumpPrewarm();
  }

  /** v14 Wave 8: after the NEWEST volume lands, low-priority pre-render the
   * z3–z5 pyramid around the site (1 + 4 + 16 = 21 tiles per product) for
   * ref+vel tilt 1 — the tiles every first viewport needs, warm before the
   * user pans/zooms (a cold first paint used to pay ~2 s per tile). */
  function prewarmNewestPyramid(entry: SiteEntry, frame: FrameEntry): void {
    if (!prewarmEnabled || !frame.meta) return;
    const geo = SITE_BY_ID.get(entry.site);
    if (!geo) return;
    const cuts = productCuts(frame.meta);
    const x3 = lonToTileX(geo.lon, 3);
    const y3 = latToTileY(geo.lat, 3);
    for (const product of ["ref", "vel"] as const) {
      if (!(cuts[product] ?? []).includes(1)) continue;
      for (let z = 3; z <= 5; z++) {
        const span = 2 ** (z - 3); // children of the site's z3 tile: 1, 2×2, 4×4
        for (let dx = 0; dx < span; dx++) {
          for (let dy = 0; dy < span; dy++) {
            enqueuePrewarmRender({
              site: entry.site,
              stamp: frame.stamp,
              product,
              tilt: 1,
              z,
              x: x3 * span + dx,
              y: y3 * span + dy,
            });
          }
        }
      }
    }
    pumpPrewarm();
  }

  function ensure(site: string): void {
    let entry = entries.get(site);
    if (!entry) {
      entry = {
        site,
        state: "downloading",
        frames: new Map(),
        error: null,
        lastUsed: now(),
        lastAttempt: 0,
        inflight: null,
        prefetching: false,
        activeProduct: "ref",
        motion: null,
        recentTiles: new Map(),
        upgradeTimer: null,
        upgradeBytes: null,
      };
      entries.set(site, entry);
      evictIfOverCap();
      // Restart-with-warm-cache: serve the newest disk-cached volume within
      // seconds, before any network round-trip lands.
      seedFromDisk(entry);
    }
    entry.lastUsed = now();
    markKeepWarm(site);
    if (entry.inflight) return;
    const cold = latestFrame(entry)?.meta == null;
    const retryableError = entry.state === "error" && now() - entry.lastAttempt > ERROR_RETRY_MS;
    if (cold || retryableError) {
      entry.inflight = loadLatest(entry)
        .then(() => {
          if (opts.autoPrefetch !== false && entries.has(site)) {
            void prefetchLoop(entry!);
          }
        })
        .finally(() => {
          entry!.inflight = null;
        });
    }
  }

  /** Poll pass: newer volume stamp on TDS → background reload and swap. */
  async function refreshAll(): Promise<void> {
    for (const entry of entries.values()) {
      if (entry.inflight || entry.state !== "ready") continue;
      try {
        const latest = await findLatestVolumeFile(entry.site, fetchOpts);
        const cur = latestFrame(entry);
        if (latest && latest.stamp !== cur?.stamp) {
          entry.inflight = loadLatest(entry)
            .then(() => {
              if (opts.autoPrefetch !== false && entries.has(entry.site)) {
                void prefetchLoop(entry);
              }
            })
            .finally(() => {
              entry.inflight = null;
            });
          await entry.inflight;
        } else if (opts.autoPrefetch !== false) {
          void prefetchLoop(entry);
        }
      } catch {
        // catalog hiccup — keep serving the current volume
      }
    }
    // v14 Wave 5 keep-warm bytes refresh: recently-viewed sites that have
    // LRU-evicted from the decoded set still track the LATEST volume —
    // download it in the background (bytes only, no decode, no steady RAM)
    // so a return visit seeds from disk in seconds. ONE site per pass, the
    // most-stale first: TDS throttles per-IP (~40 KB/s measured degraded),
    // so parallel pulls would only share the same straw.
    if (cacheDir && !keepWarmBusy) {
      const candidates = [...keepWarm.keys()]
        .filter((s) => !entries.has(s))
        .map((s) => ({ site: s, stamp: newestDiskStamp(s) }))
        .sort((a, b) => (a.stamp ?? "") < (b.stamp ?? "") ? -1 : 1);
      const pick = candidates[0];
      if (pick) {
        keepWarmBusy = true;
        void (async () => {
          try {
            const latest = await findLatestVolumeFile(pick.site, fetchOpts);
            if (latest && latest.stamp !== pick.stamp) {
              const bytes = await downloadVolume(latest.urlPath, fetchOpts);
              volumePut(pick.site, latest.stamp, bytes);
            }
          } catch {
            // catalog/download hiccup — a later pass retries
          } finally {
            keepWarmBusy = false;
          }
        })();
      }
    }
  }

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  if (opts.autoPoll !== false) {
    pollTimer = setInterval(() => {
      void refreshAll();
    }, pollMs);
    pollTimer.unref?.();
  }

  /** Shared tile/disc serve path (T2): identical lookup, coverage, cache
   * and worker-render flow; `disc` only changes the cache-key shape (the
   * `…|disc` variant) and which prewarm fan-out runs afterwards. */
  async function serveImage(req: L2TileRequest, disc: boolean): Promise<L2TileResult> {
    const entry = entries.get(req.site);
    if (!entry) {
      ensure(req.site);
      return { kind: "downloading" };
    }
    entry.lastUsed = now();
    markKeepWarm(req.site);
    entry.activeProduct = req.product;
    const frame = req.vol ? entry.frames.get(req.vol) : latestFrame(entry);
    if (!frame || !frame.meta || !frame.ready) {
      // Missing loop frame → kick the prefetch; never hang the request.
      if (entry.state !== "error") {
        ensure(req.site);
        if (latestFrame(entry)?.meta && opts.autoPrefetch !== false) void prefetchLoop(entry);
        return { kind: "downloading" };
      }
      ensure(req.site);
      return { kind: "unavailable", error: entry.error ?? "no volume" };
    }
    if (entry.state === "error" && !frame.meta) {
      return { kind: "unavailable", error: entry.error ?? "no volume" };
    }
    // Product moments covered? (loop frames decode filtered)
    const deps = L2_PRODUCTS[req.product].moments;
    const covered =
      frame.moments === null || deps.every((m) => frame.moments!.includes(m));
    if (!covered) {
      // Product switch on a filtered loop frame → background re-decode
      // from the disk-cached bytes; 202 until it lands. HIGH priority —
      // the user is polling on this product.
      void loadFrame(entry, { stamp: frame.stamp, filename: frame.filename, urlPath: frame.urlPath }, deps, { priority: "high" }).catch(() => {});
      return { kind: "downloading" };
    }
    const volumeStamp = frame.stamp;
    // Keyed by the TDS stamp (not the volume-header time) so loop frames
    // never collide even when a volume file is byte-identical. T2: disc
    // frames key like tiles with a `disc` segment instead of z/x/y.
    const key = disc
      ? `${req.site}|${frame.stamp}|${req.product}|${req.tilt}|disc`
      : `${req.site}|${frame.stamp}|${req.product}|${req.tilt}|${req.z}/${req.x}/${req.y}`;
    const prewarm = () => {
      if (disc) prewarmLoopDiscs(entry, volumeStamp, req.product, req.tilt);
      else {
        rememberTile(entry, req);
        prewarmLoopTiles(entry, volumeStamp);
      }
    };
    const memHit = memGet(key);
    if (memHit) {
      prewarm();
      return { kind: "ok", png: memHit, volumeStamp };
    }
    const diskHit = diskGet(key);
    if (diskHit) {
      memPut(key, diskHit);
      prewarm();
      return { kind: "ok", png: diskHit, volumeStamp };
    }
    // Cold render: the engine-pool worker does the CPU — the Hono thread
    // never blocks on a render, no matter how large the burst.
    const renderReq = {
      site: req.site,
      stamp: frame.stamp,
      product: req.product,
      tilt: req.tilt,
      z: req.z,
      x: req.x,
      y: req.y,
      disc: disc || undefined,
    };
    let out = await pool.render(renderReq);
    if (out.kind === "missing") {
      // The worker's volume LRU evicted this frame — re-register from the
      // disk-cached bytes and retry once.
      const bytes = volumeGet(req.site, frame.stamp);
      if (bytes) {
        const geo = SITE_BY_ID.get(req.site)!;
        try {
          await pool.register({
            site: req.site,
            stamp: frame.stamp,
            lon: geo.lon,
            lat: geo.lat,
            motion: entry.motion,
            bytes,
            moments: frame.moments ?? undefined,
            // Never replicate (v14 Wave 4) — one pinned worker, half CPU.
            replicate: false,
            priority: "high", // a user is waiting on this tile
          });
          out = await pool.render(renderReq);
        } catch {
          /* fall through to the unavailable path below */
        }
      }
      if (out.kind === "missing") {
        void loadFrame(entry, { stamp: frame.stamp, filename: frame.filename, urlPath: frame.urlPath }, frame.moments).catch(() => {});
        return { kind: "downloading" };
      }
    }
    const png = out.png;
    if (!png) return { kind: "notfound" };
    memPut(key, png);
    diskPut(key, png);
    prewarm();
    return { kind: "ok", png, volumeStamp };
  }

  return {
    status(site) {
      const entry = entries.get(site);
      const frame = entry ? latestFrame(entry) : null;
      if (!entry || !frame?.meta) {
        return {
          site,
          state: entry?.state ?? "downloading",
          downloading: entry?.state === "downloading",
          volume: null,
          time: null,
          cuts: null,
          products: null,
          radials: null,
          srv: null,
          error: entry?.error ?? null,
        };
      }
      return {
        site: entry.site,
        state: entry.state,
        downloading: entry.state === "downloading",
        volume: frame.filename,
        time: new Date(frame.meta.volumeTime).toISOString(),
        cuts: cutInfo(frame.meta),
        products: productCuts(frame.meta),
        radials: frame.meta.radialCount,
        srv: {
          motion: entry.motion
            ? { dir: Math.round(entry.motion.dir), spdKt: Math.round(entry.motion.spdKt) }
            : null,
        },
        error: entry.error,
      };
    },

    frames(site, product = "ref") {
      const entry = entries.get(site);
      if (!entry) return { site, cap: loopFrames, frames: [] };
      const deps = L2_PRODUCTS[product].moments;
      const frames: L2FrameInfo[] = [];
      const sorted = [...entry.frames.values()].sort((a, b) => (a.stamp < b.stamp ? -1 : 1));
      for (const frame of sorted) {
        const ms = stampToMs(frame.stamp);
        frames.push({
          vol: frame.stamp,
          time: ms ? new Date(ms).toISOString() : frame.stamp,
          ready:
            frame.ready &&
            frame.meta != null &&
            (frame.moments === null || deps.every((m) => frame.moments!.includes(m))),
        });
      }
      return { site, cap: loopFrames, frames };
    },

    ensure,

    tile(req) {
      return serveImage(req, false);
    },

    disc(req) {
      return serveImage({ ...req, z: 0, x: 0, y: 0 }, true);
    },

    stop() {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
      for (const entry of entries.values()) {
        if (entry.upgradeTimer) clearTimeout(entry.upgradeTimer);
        entry.upgradeTimer = null;
      }
      void pool.close();
    },
  };
}

// ------------------------------------------------------------------- routes

/** Plain GET routes. Register BEFORE the `/api/*` 404 catch-all in boot.ts. */
export function registerL2Routes(
  app: Hono<{ Bindings: HttpBindings }>,
  manager: L2Manager = createL2Manager(),
): void {
  app.get("/api/l2/:site/status", (c) => {
    const site = (c.req.param("site") ?? "").toUpperCase();
    if (!SITE_RE.test(site) || !SITE_BY_ID.has(site)) {
      return c.json({ error: "unknown NEXRAD site" }, 404);
    }
    manager.ensure(site);
    return c.json(manager.status(site), 200, {
      "cache-control": "no-store",
    });
  });

  app.get("/api/l2/:site/frames", (c) => {
    const site = (c.req.param("site") ?? "").toUpperCase();
    if (!SITE_RE.test(site) || !SITE_BY_ID.has(site)) {
      return c.json({ error: "unknown NEXRAD site" }, 404);
    }
    const productParam = (c.req.query("product") ?? "ref").toLowerCase();
    const product = isL2Product(productParam) ? productParam : "ref";
    manager.ensure(site);
    return c.json(manager.frames(site, product), 200, {
      "cache-control": "no-store",
    });
  });

  // T2: single-image loop frame — ONE full-coverage WebP per (site, volume,
  // product, tilt), 2048² in web-mercator projection over the site's
  // max-range disc quad. The client derives the quad itself from site
  // lat/lon + the 300 km range cap (src/lib/l2-disc.ts — no sidecar payload)
  // and mounts it as a MapLibre ImageSource: pan/zoom during loop playback
  // costs ZERO tile/image fetches. Same immutable-cache semantics as tiles.
  app.get("/api/l2/:site/:product/:tilt/disc.webp", async (c) => {
    const req = parseL2DiscRequest(
      {
        site: c.req.param("site"),
        product: c.req.param("product"),
        tilt: c.req.param("tilt"),
      },
      { vol: c.req.query("vol") },
    );
    if (!req) return c.json({ error: "l2 disc path not allowed" }, 404);

    const result = await manager.disc(req);
    switch (result.kind) {
      case "downloading":
        return c.json({ error: "volume downloading", site: req.site }, 202, {
          "retry-after": "5",
          "cache-control": "no-store",
        });
      case "unavailable":
        return c.json({ error: "l2 unavailable", detail: result.error }, 502, {
          "cache-control": "no-store",
        });
      case "notfound":
        return c.json({ error: "tilt/moment not in volume" }, 404);
      case "ok": {
        const etag = weakEtag(c.req.path, result.volumeStamp);
        if (etagMatches(c.req.header("if-none-match"), etag)) {
          return new Response(null, {
            status: 304,
            headers: {
              etag,
              "cache-control": "public, max-age=86400, immutable",
              "access-control-allow-origin": "*",
            },
          });
        }
        return new Response(new Uint8Array(result.png), {
          status: 200,
          headers: {
            "content-type": TILE_MIME,
            // Disc frames are immutable per (volume, product, tilt).
            "cache-control": "public, max-age=86400, immutable",
            "access-control-allow-origin": "*",
            "x-updraft-l2-volume": result.volumeStamp,
            etag,
          },
        });
      }
    }
  });

  app.get("/api/l2/:site/:product/:tilt/:z/:x/:y", async (c) => {
    const req = parseL2TileRequest(
      {
        site: c.req.param("site"),
        product: c.req.param("product"),
        tilt: c.req.param("tilt"),
        z: c.req.param("z"),
        x: c.req.param("x"),
        y: c.req.param("y"),
      },
      { vol: c.req.query("vol") },
    );
    if (!req) return c.json({ error: "l2 tile path not allowed" }, 404);

    const result = await manager.tile(req);
    switch (result.kind) {
      case "downloading":
        // Never hang the request open on a cold pull — client retries.
        return c.json({ error: "volume downloading", site: req.site }, 202, {
          "retry-after": "5",
          "cache-control": "no-store",
        });
      case "unavailable":
        return c.json({ error: "l2 unavailable", detail: result.error }, 502, {
          "cache-control": "no-store",
        });
      case "notfound":
        return c.json({ error: "tilt/moment not in volume" }, 404);
      case "ok": {
        // Tiles are immutable per (volume, product) — weak ETag keyed on the
        // path + volume stamp so loop revalidations cost a 304, not a body.
        const etag = weakEtag(c.req.path, result.volumeStamp);
        if (etagMatches(c.req.header("if-none-match"), etag)) {
          return new Response(null, {
            status: 304,
            headers: {
              etag,
              "cache-control": "public, max-age=86400, immutable",
              "access-control-allow-origin": "*",
            },
          });
        }
        return new Response(new Uint8Array(result.png), {
          status: 200,
          headers: {
            "content-type": TILE_MIME,
            // Tiles are immutable per (volume, product).
            "cache-control": "public, max-age=86400, immutable",
            "access-control-allow-origin": "*",
            "x-updraft-l2-volume": result.volumeStamp,
            etag,
          },
        });
      }
    }
  });
}
