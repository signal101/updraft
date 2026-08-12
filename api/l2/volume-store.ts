// Volume store — the worker-side half of the L2 engine pool (Wave: radar
// speed). One store lives INSIDE each engine worker (decode-worker.ts) and
// one in the inline fallback (decode-pool.ts when the bundled worker is
// absent, e.g. vitest). It owns:
//
//   - register: raw AR2V bytes → decodeVolume → createRenderer, held by
//     (site|stamp) so render tasks never see raw volumes again;
//   - render:   (site|stamp, product, tilt, z, x, y) → tile bytes (WebP);
//   - a SHARED pixel→gate LUT cache across all registered volumes — the
//     render.ts grid-signature keys make a 12-frame loop build each tile
//     LUT once, not 12×;
//   - a per-worker LRU of renderers (cap documented below) so a worker's
//     RSS stays bounded; an evicted volume answers { kind:"missing" } and
//     the manager re-registers it from the disk-cached bytes on demand.
//
// Memory doctrine: a full-moment volume is ~48 MB decoded, a
// moment-filtered loop frame ~16 MB; the cap bounds each worker at roughly
// 8 × 48 MB ≈ 380 MB worst case (typical far less — only the latest volume
// of each site decodes all moments).

import { decodeVolume } from "./decoder";
import type { L2Volume, MomentName } from "./decoder";
import { createRenderer, createLutCache } from "./render";
import type { L2Renderer } from "./render";
import type { L2ProductId } from "./products";
import type { StormMotion } from "./srv";

/** Per-worker volume cap (see memory doctrine above). v14 Wave 8: 14 = a
 * 12-frame loop + 2 headroom (a mid-rollover partial decode / the
 * all-moments upgrade of the latest). Budget: tilt-1 first-paint volumes
 * are ~7–16 MB each, so a store pins ≈ 12 × 16 MB ≈ 190 MB typical worst
 * case per site (all-moments volumes can reach ~48 MB; a same-lane second
 * site doubles the worst case — bounded by the site-pinned hash, accepted
 * as a server-side trade). */
export const VOLUME_STORE_CAP = 14;

/** Lightweight volume facts the manager needs (status/frames/readiness) —
 * the full decoded volume NEVER leaves the worker. */
export interface L2CutMeta {
  cut: number;
  elevationAngle: number;
  gateSpacing: number;
  firstGate: number;
  radialCount: number;
  /** Moment names decoded on this cut (product availability). */
  moments: MomentName[];
}

export interface L2VolumeMeta {
  site: string;
  volumeTime: number;
  vcp: number;
  radialCount: number;
  cuts: L2CutMeta[];
}

export function volumeMeta(volume: L2Volume): L2VolumeMeta {
  return {
    site: volume.site,
    volumeTime: volume.volumeTime,
    vcp: volume.vcp,
    radialCount: volume.radialCount,
    cuts: volume.cuts.map((c) => ({
      cut: c.cut,
      elevationAngle: c.elevationAngle,
      gateSpacing: c.gateSpacing,
      firstGate: c.firstGate,
      radialCount: c.radialCount,
      moments: (Object.keys(c.moments) as MomentName[]).filter((m) => c.moments[m] != null),
    })),
  };
}

export interface RegisterVolumeRequest {
  site: string;
  stamp: string;
  lon: number;
  lat: number;
  motion: StormMotion | null;
  bytes: Uint8Array;
  moments?: readonly MomentName[];
  /** true → register on EVERY pool worker (the latest, all-moments volume)
   * so tile bursts parallelize across the pool; false/omitted → pinned to a
   * single worker (loop back-frames — decode CPU is never duplicated). */
  replicate?: boolean;
  /** Queue priority (pool-side only; workers never see it). "high" = an
   * interactive latest-volume load — it must jump ahead of background loop
   * prefetch registers, which are "normal" (v14 Wave 4: a cold site used to
   * FIFO-queue behind ANOTHER site's prefetch decodes → "minutes to load"). */
  priority?: "high" | "normal";
}

export interface RenderTileTask {
  site: string;
  stamp: string;
  product: L2ProductId;
  tilt: number;
  z: number;
  x: number;
  y: number;
  /** T2: true → render the single-image loop frame (2048² web-mercator
   * full-disc WebP, render.ts renderDisc) instead of a 256² tile; z/x/y are
   * ignored (pass 0). */
  disc?: boolean;
}

export type RenderTileOutcome =
  | { kind: "ok"; png: Buffer | null }
  | { kind: "missing" };

export interface VolumeStore {
  register(req: RegisterVolumeRequest): L2VolumeMeta;
  render(req: RenderTileTask): Promise<RenderTileOutcome>;
  has(site: string, stamp: string): boolean;
  readonly size: number;
}

/** Per-worker disc-frame LUT cap (T2): each entry is 2048² int32 ≈ 16 MB,
 * so 12 entries ≈ 190 MB ceiling — comfortably above the realistic working
 * set (a few distinct gate geometries per site × the site-pinned lanes). */
export const DISC_LUT_CACHE_CAP = 12;

export function createVolumeStore(cap = VOLUME_STORE_CAP): VolumeStore {
  // One LUT cache for every volume in this worker — grid-signature keys
  // (render.ts) make volumes of the same site+VCP share tile LUTs.
  const lutCache = createLutCache();
  // T2: separate, byte-budget-aware cache for the disc-frame LUTs — same
  // grid-signature sharing (a 12-frame loop builds each disc LUT once).
  const discLutCache = createLutCache(DISC_LUT_CACHE_CAP);
  const renderers = new Map<string, L2Renderer>();

  const keyOf = (site: string, stamp: string) => `${site}|${stamp}`;

  return {
    get size() {
      return renderers.size;
    },
    has(site, stamp) {
      return renderers.has(keyOf(site, stamp));
    },
    register(req) {
      const t0 = performance.now();
      const volume = decodeVolume(req.bytes, { moments: req.moments });
      // Cheap permanent perf signal: one line per volume decode.
      console.info(
        `[l2-perf] decode ${(performance.now() - t0).toFixed(0)}ms volume ${req.site}|${req.stamp} (${(req.bytes.length / 1e6).toFixed(1)} MB, moments=${req.moments ? req.moments.join("+") : "all"})`,
      );
      const renderer = createRenderer(volume, { lon: req.lon, lat: req.lat }, {
        keyPrefix: req.site,
        motion: req.motion,
        lutCache,
        discLutCache,
      });
      const key = keyOf(req.site, req.stamp);
      renderers.delete(key);
      renderers.set(key, renderer);
      // LRU eviction: the manager re-registers from disk-cached bytes when a
      // render comes back "missing", so eviction is never fatal.
      while (renderers.size > cap) {
        const oldest = renderers.keys().next().value;
        if (oldest === undefined) break;
        renderers.delete(oldest);
      }
      return volumeMeta(volume);
    },
    async render(req) {
      const key = keyOf(req.site, req.stamp);
      const renderer = renderers.get(key);
      if (!renderer) return { kind: "missing" };
      // Touch for LRU.
      renderers.delete(key);
      renderers.set(key, renderer);
      return {
        kind: "ok",
        png: req.disc
          ? await renderer.renderDisc(req.product, req.tilt)
          : await renderer.renderTile(req.product, req.tilt, req.z, req.x, req.y),
      };
    },
  };
}
