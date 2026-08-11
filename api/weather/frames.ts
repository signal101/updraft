// Frame route + background warmer (v14 Wave 6) — the server half of the
// frame-based national mosaic. Architecture doctrine lives in
// src/lib/frames.ts; the short version: the tile path made every viewport
// pay 40–60 cold IEM tile fetches (0.7–3.5 s each), so zoom/pan trickled
// for 30–90 s. Here the server keeps 10 offsets × 15 CONUS regions = 150
// complete 1024 px WMS frames hot in a two-tier cache, and the client
// swaps them atomically — zero per-pan requests.
//
// Freshness model: mXXm WMS layers roll to a new snapshot every 5-min
// boundary under a STABLE URL, so cache keys include the absolute 5-min
// bucket the image was fetched in (frameCacheBucket — aligned with IEM's
// roll). Within a bucket the entry is served from mem/disk; at the roll the
// key changes and one new upstream render is fetched (never more than ~5
// min stale, never refetched within a bucket). If the upstream render fails
// outright, the previous bucket's image is served marked stale — a
// slightly-old complete frame beats a hole in the loop.
//
// Fair-load note: steady state is 150 renders per 5-min bucket ≈ 0.5
// req/s against IEM's WMS, comparable to one busy tile client; the
// warmer's concurrency is capped and its timer is unref'd.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  FRAME_IMAGE_PX,
  FRAME_IMAGE_PX_HI,
  FRAME_OFFSETS,
  FRAME_REGIONS,
  FRAME_TTL_MS,
  frameCacheBucket,
  frameWmsUrl,
  parseFrameRequest,
  type FrameOffset,
  type FrameRegion,
} from "../../src/lib/frames";
import { etagMatches, weakEtag } from "../etag";
import { USER_AGENT } from "./upstream";

/** WMS renders measured 2–10 s at 1024 px — worse than the tile proxy's
 * 12 s budget under IEM load, so frames get 20 s. */
export const FRAME_UPSTREAM_TIMEOUT_MS = 20_000;
/** Hi-DPI (2048 px) WMS renders take 35 s+ uncached upstream — the 20 s std
 * budget made EVERY first hi frame time out (v14 Wave 8 audit). 45 s + the
 * stale fallback keeps hi-DPI honest: slow, never dead. */
export const FRAME_UPSTREAM_TIMEOUT_HI_MS = 45_000;
export const FRAME_UPSTREAM_ATTEMPTS = 2;
export const FRAME_RETRY_DELAY_MS = 250;
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** 2 full buckets (300) + margin so a rolling bucket never evicts the
 * stale-fallback copy from memory. */
export const FRAME_MEM_CAP = 340;
/** How many buckets back the stale fallback may reach (2 ≈ 10–15 min old
 * worst case — visibly old but a complete, correctly-georeferenced frame). */
export const FRAME_STALE_BUCKETS = 2;

export interface StoredFrame {
  body: Uint8Array;
  contentType: string;
  storedAt: number;
  bucket: number;
}

export interface FrameProxyOptions {
  dir?: string | null;
  memCap?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  attempts?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  /** Upstream timeout for the 2048 px hi variant (default
   * FRAME_UPSTREAM_TIMEOUT_HI_MS — 2048 px renders run 35 s+ uncached). */
  timeoutMsHi?: number;
}

export function defaultFrameCacheDir(): string {
  // ~/.cache survives restarts/redeploys (os.tmpdir() is wiped) so warm
  // frames survive a restart.
  return process.env.FRAME_CACHE_DIR || path.join(os.homedir(), ".cache", "updraft-frames");
}

/** Cache key: identity = region × offset × the absolute bucket the image
 * was fetched in. The bucket in the key IS the freshness contract. */
export function frameKey(regionId: number, offset: FrameOffset, bucket: number, hi = false): string {
  return hi ? `${regionId}|${offset}|hi|${bucket}` : `${regionId}|${offset}|${bucket}`;
}

interface DiskMeta {
  key: string;
  contentType: string;
  storedAt: number;
  bucket: number;
  retainUntil: number;
  size: number;
}

export interface FrameProxy {
  get(
    region: FrameRegion,
    offset: FrameOffset,
    /** 2048 px viewport-detail variant (v14 Wave 7) — separate cache
     * namespace, never warmed (viewport-dependent), same bucket doctrine. */
    hi?: boolean,
  ): Promise<{ frame: StoredFrame; via: "mem" | "disk" | "origin" | "stale" } | null>;
}

export function createFrameProxy(opts: FrameProxyOptions = {}): FrameProxy {
  const now = opts.now ?? (() => Date.now());
  const fetchImpl = opts.fetchImpl ?? fetch;
  const memCap = opts.memCap ?? FRAME_MEM_CAP;
  const dir = opts.dir === null ? null : (opts.dir ?? defaultFrameCacheDir());
  const attempts = Math.max(1, opts.attempts ?? FRAME_UPSTREAM_ATTEMPTS);
  const retryDelayMs = opts.retryDelayMs ?? FRAME_RETRY_DELAY_MS;
  const timeoutMs = opts.timeoutMs ?? FRAME_UPSTREAM_TIMEOUT_MS;
  const timeoutMsHi = opts.timeoutMsHi ?? FRAME_UPSTREAM_TIMEOUT_HI_MS;

  const mem = new Map<string, StoredFrame>();
  const diskIndex = new Map<string, { meta: DiskMeta; lastAccess: number }>();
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
          const bodyPath = path.join(dir, f.replace(/\.json$/, ".png"));
          const size = fs.statSync(bodyPath).size;
          if (meta.retainUntil < now()) {
            fs.rmSync(path.join(dir, f), { force: true });
            fs.rmSync(bodyPath, { force: true });
            continue;
          }
          diskIndex.set(meta.key, { meta: { ...meta, size }, lastAccess: meta.storedAt });
        } catch {
          /* corrupt entry — ignore */
        }
      }
    } catch {
      /* disk tier unavailable — memory-only mode */
    }
  }

  function memGet(key: string): StoredFrame | null {
    const hit = mem.get(key);
    if (!hit) return null;
    mem.delete(key);
    mem.set(key, hit);
    return hit;
  }

  function memPut(key: string, frame: StoredFrame): void {
    mem.delete(key);
    mem.set(key, frame);
    while (mem.size > memCap) {
      const oldest = mem.keys().next().value;
      if (oldest === undefined) break;
      mem.delete(oldest);
    }
  }

  function diskGet(key: string): StoredFrame | null {
    if (!dir) return null;
    diskInit();
    const entry = diskIndex.get(key);
    if (!entry) return null;
    if (entry.meta.retainUntil < now()) {
      diskEvict(key);
      return null;
    }
    try {
      const body = fs.readFileSync(path.join(dir, `${fileOf(key)}.png`));
      entry.lastAccess = now();
      return {
        body: new Uint8Array(body),
        contentType: entry.meta.contentType,
        storedAt: entry.meta.storedAt,
        bucket: entry.meta.bucket,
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
    const base = path.join(dir, fileOf(key));
    fs.rmSync(`${base}.png`, { force: true });
    fs.rmSync(`${base}.json`, { force: true });
  }

  /** Retention = current bucket + stale lookback + one roll of slack, in
   * absolute time. Older frames are useless (the loop never shows them)
   * and would accumulate 150 × ~300 KB per bucket forever. */
  function retainUntilFor(bucket: number): number {
    return (bucket + 1 + FRAME_STALE_BUCKETS + 1) * FRAME_TTL_MS;
  }

  function diskPut(key: string, frame: StoredFrame): void {
    if (!dir || frame.body.byteLength > MAX_FRAME_BYTES) return;
    diskInit();
    try {
      const base = path.join(dir, fileOf(key));
      const meta: DiskMeta = {
        key,
        contentType: frame.contentType,
        storedAt: frame.storedAt,
        bucket: frame.bucket,
        retainUntil: retainUntilFor(frame.bucket),
        size: frame.body.byteLength,
      };
      fs.writeFileSync(`${base}.png`, frame.body);
      fs.writeFileSync(`${base}.json`, JSON.stringify(meta));
      diskIndex.set(key, { meta, lastAccess: now() });
      // Opportunistic expiry sweep (cheap: index is ~hundreds of entries).
      const t = now();
      for (const [k, e] of [...diskIndex]) {
        if (e.meta.retainUntil < t) diskEvict(k);
      }
    } catch {
      /* disk write failure must never break the response path */
    }
  }

  const inflight = new Map<string, Promise<StoredFrame | null>>();

  async function fetchOnce(url: string, budgetMs: number): Promise<Uint8Array | null> {
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "image/png,image/*" },
        signal: AbortSignal.timeout(budgetMs),
      });
      // WMS render failures (5xx) fall through to retry/stale/502 — a
      // never-cached region must not poison the cache with an error body.
      if (res.status !== 200) return null;
      const body = new Uint8Array(await res.arrayBuffer());
      if (body.byteLength === 0 || body.byteLength > MAX_FRAME_BYTES) return null;
      return body;
    } catch {
      return null;
    }
  }

  async function fetchUpstream(url: string, budgetMs: number): Promise<Uint8Array | null> {
    for (let attempt = 1; ; attempt++) {
      const body = await fetchOnce(url, budgetMs);
      if (body || attempt >= attempts) return body;
      await new Promise((r) => setTimeout(r, retryDelayMs));
    }
  }

  /** Previous-bucket image for the same region×offset, newest first. */
  function staleFallback(regionId: number, offset: FrameOffset, bucket: number, hi = false): StoredFrame | null {
    for (let back = 1; back <= FRAME_STALE_BUCKETS; back++) {
      const key = frameKey(regionId, offset, bucket - back, hi);
      const hit = memGet(key) ?? diskGet(key);
      if (hit) return hit;
    }
    return null;
  }

  return {
    async get(region, offset, hi = false) {
      const bucket = frameCacheBucket(now());
      const key = frameKey(region.id, offset, bucket, hi);
      const memHit = memGet(key);
      if (memHit) return { frame: memHit, via: "mem" };
      const diskHit = diskGet(key);
      if (diskHit) {
        memPut(key, diskHit);
        return { frame: diskHit, via: "disk" };
      }

      let p = inflight.get(key);
      if (!p) {
        const url = frameWmsUrl(region, offset, hi ? FRAME_IMAGE_PX_HI : FRAME_IMAGE_PX);
        p = fetchUpstream(url, hi ? timeoutMsHi : timeoutMs)
          .then((body) => {
            if (!body) return null;
            const frame: StoredFrame = {
              body,
              contentType: "image/png",
              storedAt: now(),
              bucket,
            };
            memPut(key, frame);
            diskPut(key, frame);
            return frame;
          })
          .finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      const frame = await p;
      if (frame) return { frame, via: "origin" };
      const stale = staleFallback(region.id, offset, bucket, hi);
      if (stale) return { frame: stale, via: "stale" };
      return null;
    },
  };
}

// ------------------------------------------------------- background warmer

export interface FrameWarmItem {
  region: FrameRegion;
  offset: FrameOffset;
}

/** The warm plan for one bucket: every frame the client can ask for —
 * 15 regions × 10 rolling offsets = 150 images. */
export function frameWarmPlan(_nowMs: number): FrameWarmItem[] {
  const plan: FrameWarmItem[] = [];
  for (const offset of FRAME_OFFSETS) {
    for (const region of FRAME_REGIONS) {
      plan.push({ region, offset });
    }
  }
  return plan;
}

export interface FrameWarmerOptions {
  intervalMs?: number;
  concurrency?: number;
}

export interface FrameWarmer {
  stop(): void;
}

/** Keep the current bucket's 150 frames hot through the proxy. One pass on
 * start, then every intervalMs (30 s default so a bucket roll is picked up
 * well inside its window); a still-running pass is never overlapped. All
 * failures are swallowed — the proxy's retry/stale path is the net. */
export function startFrameWarmer(proxy: FrameProxy, opts: FrameWarmerOptions = {}): FrameWarmer {
  const intervalMs = opts.intervalMs ?? 30_000;
  const concurrency = Math.max(1, opts.concurrency ?? 6);
  let running = false;
  let stopped = false;

  async function pass(): Promise<void> {
    if (running || stopped) return;
    running = true;
    try {
      const plan = frameWarmPlan(Date.now());
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < plan.length && !stopped) {
          const item = plan[next++];
          try {
            await proxy.get(item.region, item.offset);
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

// ------------------------------------------------------------------- route

/** Seconds until the current bucket rolls — the honest max-age for a fresh
 * frame (browser/SW revalidate exactly when the content may change). */
export function frameFreshMaxAgeSec(nowMs: number): number {
  return Math.max(1, Math.ceil(((frameCacheBucket(nowMs) + 1) * FRAME_TTL_MS - nowMs) / 1000));
}

/** Stale frames get a short leash: the next request re-attempts origin. */
export const FRAME_STALE_MAX_AGE_SEC = 20;

/** Plain GET route. Register BEFORE the `/api/*` 404 catch-all in api/boot.ts. */
export function registerFrameRoutes(
  app: Hono<{ Bindings: HttpBindings }>,
  proxy: FrameProxy = createFrameProxy(),
  now: () => number = () => Date.now(),
): void {
  const handler = (hi: boolean) => async (c: Context) => {
    const region = c.req.param("region");
    const offsetFile = c.req.param("offsetFile");
    const parsed = region && offsetFile ? parseFrameRequest(region, offsetFile) : null;
    if (!parsed) {
      return c.json({ error: "frame path not allowed" }, 400);
    }
    const resolved = await proxy.get(parsed.region, parsed.offset, hi);
    if (!resolved) {
      return c.json({ error: "upstream frame unavailable" }, 502);
    }
    const { frame, via } = resolved;
    const maxAge = via === "stale" ? FRAME_STALE_MAX_AGE_SEC : frameFreshMaxAgeSec(now());
    const cacheControl = `public, max-age=${maxAge}`;
    // Weak ETag keyed on path + storedAt: repeat serves of the same bucket's
    // frame revalidate free (304), a bucket roll yields a new tag.
    const etag = weakEtag(c.req.path, frame.storedAt);
    if (etagMatches(c.req.header("if-none-match"), etag)) {
      return new Response(null, {
        status: 304,
        headers: { etag, "cache-control": cacheControl, "access-control-allow-origin": "*" },
      });
    }
    return new Response(frame.body as unknown as ConstructorParameters<typeof Response>[0], {
      status: 200,
      headers: {
        "content-type": frame.contentType,
        "cache-control": cacheControl,
        "access-control-allow-origin": "*",
        "x-updraft-cache": via,
        etag,
        ...(via === "stale" ? { "x-updraft-stale": "1" } : {}),
      },
    });
  };

  // 2048 px viewport-detail variant (v14 Wave 7) — same doctrine, separate
  // namespace; lazily cached (the warmer can't know user viewports).
  app.get("/api/frames/n0q/hi/:region/:offsetFile", handler(true));
  app.get("/api/frames/n0q/:region/:offsetFile", handler(false));
}
