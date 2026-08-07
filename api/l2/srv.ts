// SRV (storm-relative velocity) — radial velocity with a storm-motion
// vector removed. The motion comes from OUR OWN model sounding kinematics
// (api/weather/msounding.ts HRRR point sounding at the site coordinates →
// the validated Bunkers right-mover from src/lib/skewt.ts), cached per
// site+hour. When the sounding is unavailable the manager serves SRV = raw
// velocity and the status payload says so — the client shows the honest
// "SRV = RAW VELOCITY (NO STORM MOTION)" chip instead of a fake product.
//
// Azimuthal correction (exact): the radial component of a constant storm
// motion vector c = (u, v) along a beam pointing at azimuth az (deg true,
// outbound-positive) is c·ê = u·sin(az) + v·cos(az) = |SM|·cos(az − az_SM),
// so V_sr(r, az) = V_radial(r, az) − |SM|·cos(az − az_SM). Unit-tested
// below in srv.test.ts.

import type { L2Cut } from "./decoder";
import { momentValue } from "./decoder";
import { quantizeRows } from "./kdp";
import type { DerivedMomentData } from "./kdp";

const DEG = Math.PI / 180;

export interface StormMotion {
  /** Eastward / northward components, knots. */
  uKt: number;
  vKt: number;
  /** Direction the storm moves TOWARD (deg true) and speed (kt). */
  dir: number;
  spdKt: number;
}

export function motionFromUV(uKt: number, vKt: number): StormMotion {
  const spdKt = Math.hypot(uKt, vKt);
  const dir = (Math.atan2(uKt, vKt) / DEG + 360) % 360;
  return { uKt, vKt, dir, spdKt };
}

/** Radial component of the storm motion along azimuth `azimuthDeg`
 * (outbound-positive, kt). |SM|·cos(az − az_SM) in vector form. */
export function stormMotionRadial(motion: StormMotion, azimuthDeg: number): number {
  const az = azimuthDeg * DEG;
  return motion.uKt * Math.sin(az) + motion.vKt * Math.cos(az);
}

/** Storm-relative velocity for one radial value (kt). */
export function subtractStormMotion(
  vKt: number,
  azimuthDeg: number,
  motion: StormMotion,
): number {
  return vKt - stormMotionRadial(motion, azimuthDeg);
}

/** SRV quantization: v ∈ [-125, +125] kt → raw ∈ [2000, 52000] (0.05 kt
 * resolution, finer than the 0.5-kt super-res VEL moment). */
export const SRV_QUANT_SCALE = 200;
export const SRV_QUANT_OFFSET = 27000;

/** Build a synthetic 16-bit SRV moment from a cut's VEL moment and the
 * storm motion: per-radial azimuthal subtraction, then quantized so the
 * standard renderer + VEL palette serve it unchanged. Null with no VEL. */
export function deriveSrvMoment(cut: L2Cut, motion: StormMotion): DerivedMomentData | null {
  const vel = cut.moments.VEL;
  if (!vel) return null;
  const rows: Array<Array<number | null>> = [];
  for (let r = 0; r < vel.data.length; r++) {
    const az = cut.azimuths[r];
    const smr = stormMotionRadial(motion, az);
    const row: Array<number | null> = new Array(vel.numGates);
    for (let g = 0; g < vel.numGates; g++) {
      const v = momentValue(vel.data[r][g], vel.scale, vel.offset);
      row[g] = v === null ? null : v - smr;
    }
    rows.push(row);
  }
  return {
    data: quantizeRows(rows, SRV_QUANT_SCALE, SRV_QUANT_OFFSET),
    scale: SRV_QUANT_SCALE,
    offset: SRV_QUANT_OFFSET,
    wordSize: 16,
    numGates: vel.numGates,
  };
}

// ------------------------------------------------------ motion provider
// Bunkers right-mover from our own HRRR point sounding at the radar site,
// cached per site + UTC hour (storm motion evolves slowly; the sounding is
// the f00 analysis of the latest run). Fail-soft: null → raw-velocity SRV.

import { windColumn, bunkersRightMover } from "../../src/lib/skewt";
import { getModelSounding } from "../weather/msounding";

export interface MotionProviderOptions {
  /** Injectable for tests — defaults to the HRRR sounding path. */
  soundingFn?: typeof getModelSounding;
  now?: () => number;
}

interface MotionCacheEntry {
  motion: StormMotion | null;
  at: number;
}

const MOTION_CACHE_TTL_MS = 60 * 60 * 1000; // per site+hour

/** Compute the Bunkers RM storm motion (kt) at (lat, lon) from the latest
 * HRRR f00 sounding. Null when the sounding/kinematics are unavailable. */
export async function stormMotionFromSounding(
  lat: number,
  lon: number,
  opts: MotionProviderOptions = {},
): Promise<StormMotion | null> {
  const soundingFn = opts.soundingFn ?? getModelSounding;
  try {
    const res = await soundingFn("hrrr", lat, lon, undefined, (opts.now ?? Date.now)());
    if (!res.ok) return null;
    // windColumn wants {hght, uKt, vKt} levels and a surface height; the
    // lowest usable pressure level stands in for the surface.
    const usable = res.levels.filter((l) => l.h != null && l.u != null && l.v != null);
    if (usable.length < 3) return null;
    const sfcH = usable[0].h as number;
    const col = windColumn(
      usable.map((l) => ({ pres: l.p, hght: l.h, tC: l.t ?? 0, tdC: l.td, uKt: l.u, vKt: l.v })),
      sfcH,
    );
    const rm = bunkersRightMover(col);
    if (!rm) return null;
    return motionFromUV(rm.uKt, rm.vKt);
  } catch {
    return null;
  }
}

/** Per-site+hour cached storm motion. */
export function createStormMotionCache(opts: MotionProviderOptions = {}): {
  get(site: string, lat: number, lon: number): Promise<StormMotion | null>;
  clear(): void;
} {
  const now = opts.now ?? (() => Date.now());
  const cache = new Map<string, MotionCacheEntry>();
  const inflight = new Map<string, Promise<StormMotion | null>>();
  return {
    get(site, lat, lon) {
      const hourKey = `${site}|${Math.floor(now() / MOTION_CACHE_TTL_MS)}`;
      const hit = cache.get(hourKey);
      if (hit) return Promise.resolve(hit.motion);
      const pending = inflight.get(hourKey);
      if (pending) return pending;
      const p = stormMotionFromSounding(lat, lon, opts)
        .then((motion) => {
          cache.set(hourKey, { motion, at: now() });
          inflight.delete(hourKey);
          return motion;
        })
        .catch(() => {
          cache.set(hourKey, { motion: null, at: now() });
          inflight.delete(hourKey);
          return null;
        });
      inflight.set(hourKey, p);
      return p;
    },
    clear() {
      cache.clear();
      inflight.clear();
    },
  };
}
