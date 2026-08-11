// SRV (storm-relative velocity) — radial velocity with a storm-motion
// vector removed. The motion comes from OBSERVED soundings only: the
// latest IEM raob.py profile at the nearest RAOB station to the radar
// (api/weather/raob.ts) → a Bunkers right-mover computed server-side from
// the minimal wind math ported below, cached per site+hour. When no
// sounding is available the manager serves SRV = raw velocity and the
// status payload says so — the client shows the honest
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
// Bunkers right-mover from the OBSERVED sounding at the RAOB station
// nearest the radar site, cached per site + UTC hour (storm motion evolves
// slowly; raob.ts itself caches the profile 30 min + last-good). Fail-soft:
// null → raw-velocity SRV. The wind math below is a minimal server-side
// port (server/client split — we do not import from src/); it mirrors the
// validated src/lib/skewt.ts kinematics.

import type { RaobProfile } from "../../contracts/raob";
import { getLatestSounding, nearestRaobStation } from "../weather/raob";

export interface WindLevel {
  agl: number; // m above the lowest usable level
  uKt: number; // +east
  vKt: number; // +north
}

/** drct/sknt (deg FROM, kt) → u/v (kt). */
function windToUV(drct: number, sknt: number): { u: number; v: number } {
  const rad = drct * DEG;
  return { u: -sknt * Math.sin(rad), v: -sknt * Math.cos(rad) };
}

/**
 * Observed profile → height-sorted wind column in m AGL. Levels missing a
 * height or a wind are dropped; the lowest usable level is the AGL datum.
 */
export function windColumnFromProfile(profile: RaobProfile): WindLevel[] {
  const usable = profile.profile.filter((l) => l.hght != null && l.drct != null && l.sknt != null);
  if (usable.length === 0) return [];
  const sfcH = usable[0].hght as number; // profile is sorted pres-desc
  return usable
    .map((l) => {
      const uv = windToUV(l.drct as number, l.sknt as number);
      return { agl: (l.hght as number) - sfcH, uKt: uv.u, vKt: uv.v };
    })
    .filter((w) => w.agl >= -50)
    .sort((a, b) => a.agl - b.agl);
}

/** Linear-in-height wind interpolation; null above the column top. */
export function interpWind(col: WindLevel[], agl: number): { u: number; v: number } | null {
  if (col.length === 0) return null;
  if (agl <= col[0].agl) return { u: col[0].uKt, v: col[0].vKt };
  if (agl >= col[col.length - 1].agl) return null;
  for (let i = 0; i < col.length - 1; i++) {
    const a = col[i];
    const b = col[i + 1];
    if (agl < a.agl || agl > b.agl) continue;
    const t = (agl - a.agl) / (b.agl - a.agl);
    return { u: a.uKt + t * (b.uKt - a.uKt), v: a.vKt + t * (b.vKt - a.vKt) };
  }
  return null;
}

/** Height-weighted mean wind (kt) over 0..topAgl, 100 m steps. */
export function meanWind(col: WindLevel[], topAgl: number): { u: number; v: number } | null {
  let numU = 0;
  let numV = 0;
  let den = 0;
  const step = 100;
  for (let z = step / 2; z < topAgl; z += step) {
    const w = interpWind(col, z);
    if (!w) continue;
    numU += w.u * step;
    numV += w.v * step;
    den += step;
  }
  return den > 0 ? { u: numU / den, v: numV / den } : null;
}

/**
 * Bunkers right-mover storm motion (kt), canonical ID method: RM = M + D,
 * where M is the 0–6 km AGL mean wind and D = 7.5 m/s perpendicular to the
 * RIGHT of the 0–6 km shear vector S: D = 7.5·(Sy, −Sx)/|S| (Bunkers et
 * al. 2000). 7.5 m/s ≈ 14.6 kt.
 */
export function bunkersRightMoverKt(col: WindLevel[]): { uKt: number; vKt: number } | null {
  const sfc = col.length > 0 ? { u: col[0].uKt, v: col[0].vKt } : null;
  const top = interpWind(col, 6000);
  const mean = meanWind(col, 6000);
  if (!sfc || !top || !mean) return null;
  const sx = top.u - sfc.u;
  const sy = top.v - sfc.v;
  const mag = Math.hypot(sx, sy);
  if (mag < 1e-6) return { uKt: mean.u, vKt: mean.v }; // calm shear: ride the mean flow
  const devKt = 7.5 / 0.514444; // 7.5 m/s in kt
  return { uKt: mean.u + (devKt * sy) / mag, vKt: mean.v + (devKt * -sx) / mag };
}

/**
 * Injectable observed-sounding source for the motion provider: (lat, lon)
 * → the latest observed profile near that point, or null when unavailable.
 * Default: nearest RAOB station (haversine) → IEM raob.py via raob.ts.
 */
export type RaobSoundingFn = (lat: number, lon: number) => Promise<RaobProfile | null>;

const defaultSoundingFn: RaobSoundingFn = async (lat, lon) => {
  const station = nearestRaobStation(lat, lon);
  if (!station) return null;
  try {
    return (await getLatestSounding(station.id)).profile;
  } catch {
    return null;
  }
};

export interface MotionProviderOptions {
  /** Injectable for tests — defaults to the observed-RAOB path. */
  soundingFn?: RaobSoundingFn;
  now?: () => number;
}

interface MotionCacheEntry {
  motion: StormMotion | null;
  at: number;
}

const MOTION_CACHE_TTL_MS = 60 * 60 * 1000; // per site+hour

/** Compute the Bunkers RM storm motion (kt) at (lat, lon) from the latest
 * OBSERVED sounding at the nearest RAOB station. Null when no sounding or
 * usable wind column is available. */
export async function stormMotionFromSounding(
  lat: number,
  lon: number,
  opts: MotionProviderOptions = {},
): Promise<StormMotion | null> {
  const soundingFn = opts.soundingFn ?? defaultSoundingFn;
  try {
    const profile = await soundingFn(lat, lon);
    if (!profile) return null;
    const col = windColumnFromProfile(profile);
    const rm = bunkersRightMoverKt(col);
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
