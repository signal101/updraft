// Model point-soundings (v11 Wave 1D) — shared registry, unit conversions,
// hodograph kinematics composition, and `&snd=` deep-link (de)serialization.
// Click anywhere on the map in SOUNDINGS mode → a skew-T / hodograph profile
// extracted from gridded model data (UCAR THREDDS ncWMS2 GetVerticalProfile /
// GetTimeseries via the api/weather/msounding.ts proxy), rendered in the same
// panel as the observed RAOB soundings.
//
// Registry notes (every layer name / elevation range verified live against
// GetCapabilities + real GetVerticalProfile/GetTimeseries calls 2026-08-04):
//   - HRRR CONUS_2p5km: only FIVE isobaric levels (500/700/850/925/1000 hPa)
//     — far too coarse for parcel math, so it carries the coarse honesty
//     flag. It is also the only model with an explicit isobaric dewpoint.
//   - RAP CONUS_13km: 37 isobaric levels (100–1000 hPa every 25 hPa) —
//     INCLUDED (≥10-level bar). No isobaric/2 m dewpoint: derived from RH.
//     MSLP is the MAPS reduction layer (same one Wave 1C maps).
//   - GFS Global_0p25deg: 41 isobaric levels (0.01–1000 hPa). No isobaric
//     dewpoint → RH-derived; explicit 2 m dewpoint.
//   - NAM CONUS_12km: 29 isobaric levels (100–1000 hPa). Same RH/2 m setup
//     as GFS.
// Kinematics (0–1/0–3 km SRH, 0–6 km shear) reuse the SHARPpy-validated
// skewt.ts wind-column machinery — no duplicated physics. Parcel CAPE/CIN
// is intentionally NOT surfaced for model profiles (out of scope).

import type { ModelSoundingLevel, ModelSoundingOk } from '../../contracts/msounding';
import type { RaobProfile } from '../../contracts/raob';
import { MODEL_IDS, RUN_TOKEN_RE } from './models';
import type { ModelId } from './models';
import {
  KT,
  bulkShear,
  bunkersRightMover,
  meanWind,
  saturationVaporPressure,
  srh,
  windColumn,
} from './skewt';
import type { CleanLevel } from './skewt';

// ------------------------------------------------------------------ registry

export interface MsndLayers {
  /** Isobaric temperature. */
  t: string;
  /** Isobaric geopotential height (gpm). */
  hgt: string;
  /** Explicit isobaric dewpoint (HRRR only) — wins over `rh` when present. */
  dew?: string;
  /** Isobaric relative humidity (%) — dewpoint derived via Magnus/Bolton. */
  rh?: string;
  /** Combined isobaric u/v group layer (one CSV returns both components). */
  uv: string;
  /** 2 m temperature. */
  t2m: string;
  /** Explicit 2 m dewpoint — wins over `rh2m`. */
  td2m?: string;
  /** 2 m relative humidity (%). */
  rh2m?: string;
  /** Combined 10 m u/v group layer. */
  uv10: string;
  /** Mean sea-level pressure. */
  mslp: string;
  /** Surface (ground) pressure — anchors the synthetic 2 m level. */
  psfc: string;
}

export interface MsndSpec {
  id: ModelId;
  /** Isobaric levels the model serves (GetCapabilities-verified). */
  levelsCount: number;
  /** True when the isobaric grid is too coarse for parcel work (HRRR). */
  coarse: boolean;
  /** Full isobaric ELEVATION range as "minPa/maxPa" (ascending, verified). */
  elevationRange: string;
  layers: MsndLayers;
  /** Forecast hours available for point soundings (v12 Wave 3C) — each
   * model's actual TIME coverage from the live WMS GetCapabilities
   * (verified 2026-08-04):
   *   HRRR PT1H to f18, RAP PT1H to f21, NAM PT3H to f84, GFS PT3H to
   *   f384 (scrub capped at f120 — deeper hours are climate-range). */
  forecastHours: readonly number[];
  /** Registry note shown in the panel sub-line. */
  note: string;
}

const UV_ISOBARIC_GROUP = 'u-component_of_wind_isobaric:v-component_of_wind_isobaric-group';
const UV_10M_GROUP = 'u-component_of_wind_height_above_ground:v-component_of_wind_height_above_ground-group';

export const MSND_MODELS: Record<ModelId, MsndSpec> = {
  hrrr: {
    id: 'hrrr',
    levelsCount: 5,
    coarse: true,
    elevationRange: '50000/100000',
    forecastHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
    layers: {
      t: 'Temperature_isobaric',
      hgt: 'Geopotential_height_isobaric',
      dew: 'Dewpoint_temperature_isobaric',
      uv: UV_ISOBARIC_GROUP,
      t2m: 'Temperature_height_above_ground',
      td2m: 'Dewpoint_temperature_height_above_ground',
      uv10: UV_10M_GROUP,
      mslp: 'Pressure_reduced_to_MSL_msl',
      psfc: 'Pressure_surface',
    },
    note: 'Only 5 isobaric levels — coarse vertical grid',
  },
  rap: {
    id: 'rap',
    // Verified from GetCapabilities 2026-08-04: 37 levels (100–1000 hPa per
    // 25 hPa) — clears the ≥10-level bar, so RAP IS included.
    levelsCount: 37,
    coarse: false,
    elevationRange: '10000/100000',
    layers: {
      t: 'Temperature_isobaric',
      hgt: 'Geopotential_height_isobaric',
      rh: 'Relative_humidity_isobaric',
      uv: UV_ISOBARIC_GROUP,
      t2m: 'Temperature_height_above_ground',
      rh2m: 'Relative_humidity_height_above_ground',
      uv10: UV_10M_GROUP,
      mslp: 'MSLP_MAPS_System_Reduction_msl',
      psfc: 'Pressure_surface',
    },
    forecastHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21],
    note: 'Dewpoint derived from RH (no explicit field)',
  },
  gfs: {
    id: 'gfs',
    levelsCount: 41,
    coarse: false,
    elevationRange: '1/100000',
    layers: {
      t: 'Temperature_isobaric',
      hgt: 'Geopotential_height_isobaric',
      rh: 'Relative_humidity_isobaric',
      uv: UV_ISOBARIC_GROUP,
      t2m: 'Temperature_height_above_ground',
      td2m: 'Dewpoint_temperature_height_above_ground',
      uv10: UV_10M_GROUP,
      mslp: 'Pressure_reduced_to_MSL_msl',
      psfc: 'Pressure_surface',
    },
    // GetCapabilities PT3H coverage actually reaches f384 (verified
    // 2026-08-04); the scrub is capped at f120.
    forecastHours: [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84, 87, 90, 93, 96, 99, 102, 105, 108, 111, 114, 117, 120],
    note: 'Dewpoint derived from RH aloft (explicit 2 m dewpoint)',
  },
  nam: {
    id: 'nam',
    levelsCount: 29,
    coarse: false,
    elevationRange: '10000/100000',
    layers: {
      t: 'Temperature_isobaric',
      hgt: 'Geopotential_height_isobaric',
      rh: 'Relative_humidity_isobaric',
      uv: UV_ISOBARIC_GROUP,
      t2m: 'Temperature_height_above_ground',
      td2m: 'Dewpoint_temperature_height_above_ground',
      uv10: UV_10M_GROUP,
      mslp: 'Pressure_reduced_to_MSL_msl',
      psfc: 'Pressure_surface',
    },
    // GetCapabilities PT3H coverage verified 2026-08-04 (f00–f84).
    forecastHours: [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84],
    note: 'Dewpoint derived from RH aloft (explicit 2 m dewpoint)',
  },
  // AIGEFS (v11 Wave 2B) is an ensemble-STATISTICS feed (`_unweightedMean` /
  // `_stdDev` layers), not a member-profile feed — a mean sounding would
  // carry no parcel physics, so it is excluded from point soundings:
  // levelsCount 0 fails the MSND_MODEL_IDS filter below and the API guard
  // rejects it explicitly.
  aigefs: {
    id: 'aigefs',
    levelsCount: 0,
    coarse: false,
    elevationRange: '',
    layers: {
      t: 'Temperature_isobaric_unweightedMean',
      hgt: 'Geopotential_height_isobaric_unweightedMean',
      uv: 'u-component_of_wind_isobaric_unweightedMean:v-component_of_wind_isobaric_unweightedMean-group',
      t2m: 'Temperature_height_above_ground_unweightedMean',
      uv10: 'u-component_of_wind_height_above_ground_unweightedMean:v-component_of_wind_height_above_ground_unweightedMean-group',
      mslp: 'Pressure_reduced_to_MSL_msl_unweightedMean',
      psfc: 'Pressure_reduced_to_MSL_msl_unweightedMean',
    },
    forecastHours: [],
    note: 'Ensemble statistics only — no point soundings',
  },
};

/** Models that serve point soundings (the four deterministic models —
 * RAP verified ≥10 levels; AIGEFS excluded, statistics-only feed). */
export const MSND_MODEL_IDS: readonly ModelId[] = MODEL_IDS.filter((m) => MSND_MODELS[m].levelsCount >= 10 || MSND_MODELS[m].coarse);

/** CONUS-ish request bounds (matches the MODELS-mode overlay extent). */
export const MSND_BOUNDS = { latMin: 24, latMax: 50, lonMin: -125, lonMax: -66 } as const;

/** True when the point is inside the model-sounding request bounds. */
export function msndInBounds(lat: number, lon: number): boolean {
  return lat >= MSND_BOUNDS.latMin && lat <= MSND_BOUNDS.latMax && lon >= MSND_BOUNDS.lonMin && lon <= MSND_BOUNDS.lonMax;
}

// ------------------------------------------------------------ forecast hours

/** True when `fh` is a forecast hour the model actually serves (registry). */
export function msndValidFh(model: ModelId, fh: number): boolean {
  return MSND_MODELS[model].forecastHours.includes(fh);
}

/** Nearest served forecast hour (scrub clamping on model switch). */
export function msndClampFh(model: ModelId, fh: number): number {
  const list = MSND_MODELS[model].forecastHours;
  if (list.length === 0) return 0;
  let best = list[0];
  for (const h of list) if (Math.abs(h - fh) < Math.abs(best - fh)) best = h;
  return best;
}

/** "F006" / "F12" style label (0-padded to 2, 3 when ≥ 100). */
export function fmtFh(fh: number): string {
  return `F${String(fh).padStart(2, '0')}`;
}

// --------------------------------------------------------------- conversions

/** Kelvin → °C. */
export function kToC(k: number): number {
  return k - 273.15;
}

/** m/s → knots. */
export function msToKt(ms: number): number {
  return ms / KT;
}

/** Pa → hPa. */
export function paToHpa(pa: number): number {
  return pa / 100;
}

/**
 * Dewpoint (°C) from temperature (°C) and relative humidity (%), via the
 * Bolton (1980) saturation vapor pressure used throughout skewt.ts:
 * e = (rh/100)·es(t), then invert Magnus. RH is clamped to (0, 100].
 */
export function dewpointFromRhC(tC: number, rhPct: number): number {
  const rh = Math.min(Math.max(rhPct, 0.01), 100) / 100;
  const e = rh * saturationVaporPressure(tC);
  const ln = Math.log(e / 6.112);
  return (243.5 * ln) / (17.67 - ln);
}

/** u/v (kt) → meteorological direction (deg FROM) + speed (kt). */
export function uvToDirSpd(uKt: number, vKt: number): { drct: number; sknt: number } {
  const drct = (Math.atan2(-uKt, -vKt) * 180) / Math.PI;
  return { drct: (drct + 360) % 360, sknt: Math.hypot(uKt, vKt) };
}

// ---------------------------------------------------------------- deep links

export interface MsndSelection {
  model: ModelId;
  lat: number;
  lon: number;
}

const MSND_LINK_RE = /^model:(hrrr|rap|gfs|nam)@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/;

/** Parse `snd=model:hrrr@35.2,-97.45`. Null when malformed or out of bounds. */
export function parseMsndLink(v: string | null | undefined): MsndSelection | null {
  if (!v) return null;
  const m = MSND_LINK_RE.exec(v.trim().toLowerCase());
  if (!m) return null;
  const lat = parseFloat(m[2]);
  const lon = parseFloat(m[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  // Only CONUS-coverage points deep-link (server enforces the same bounds).
  if (!msndInBounds(lat, lon)) return null;
  return { model: m[1] as ModelId, lat, lon };
}

/** Serialize a model-sounding selection for `&snd=` (2-decimal point). */
export function serializeMsndLink(sel: MsndSelection): string {
  return `model:${sel.model}@${sel.lat.toFixed(2)},${sel.lon.toFixed(2)}`;
}

/** Proxied model-sounding JSON endpoint (Hono GET — direct consumers). */
export function msndSoundingUrl(sel: MsndSelection, run?: string | null, fh?: number): string {
  const p = new URLSearchParams({ model: sel.model, lat: sel.lat.toFixed(3), lon: sel.lon.toFixed(3) });
  if (run && RUN_TOKEN_RE.test(run)) p.set('run', run);
  if (fh != null && fh > 0 && msndValidFh(sel.model, fh)) p.set('fh', String(fh));
  return `/api/models/sounding?${p.toString()}`;
}

// --------------------------------------------------------- profile conversion

/**
 * Hypsometric estimate of the surface (ground) height from the isobaric
 * profile and surface pressure: h_sfc = h0 − (Rd·Tv/g)·ln(p_sfc/p0), with Tv
 * the virtual temperature of the lowest isobaric level above the ground.
 * Null when the inputs are missing or the surface sits above the lowest
 * isobaric level (high terrain).
 */
export function estimateSurfaceHeightM(levels: ModelSoundingLevel[], psfcHpa: number | null): number | null {
  if (psfcHpa == null || !Number.isFinite(psfcHpa)) return null;
  const sorted = [...levels].filter((l) => l.h != null && l.t != null).sort((a, b) => b.p - a.p);
  const lo = sorted[0];
  if (!lo || lo.h == null || lo.t == null) return null;
  const RD = 287.05;
  const G = 9.80665;
  // Virtual temperature with the level's dewpoint when available.
  let tv = lo.t + 273.15;
  if (lo.td != null) {
    const e = Math.min(saturationVaporPressure(lo.td), lo.p * 0.99);
    const r = (621.97 * e) / (lo.p - e) / 1000; // kg/kg
    tv *= 1 + 0.61 * r;
  }
  // Hypsometric in BOTH directions: psfc below the lowest isobaric pressure
  // means the ground sits above that level (e.g. Oklahoma psfc ≈ 968 hPa vs
  // the 1000 hPa surface at ~70 m) — extrapolate up; psfc above it (low
  // terrain) interpolates down. Sanity-clamped: nonsense inputs → null.
  const h = lo.h - ((RD * tv) / G) * Math.log(psfcHpa / lo.p);
  if (!Number.isFinite(h) || h < -600 || h > 5000 || Math.abs(h - lo.h) > 3200) return null;
  return h;
}

/**
 * Model sounding → RAOB-shaped profile so the existing skew-T panel and the
 * SHARPpy-validated analysis run unchanged on gridded data. A synthetic
 * near-surface level (2 m T/Td, 10 m wind) is prepended at the surface
 * pressure with the hypsometric-estimated ground height. Levels with a valid
 * temperature only; sorted by descending pressure.
 */
export function modelSoundingToRaob(res: ModelSoundingOk): RaobProfile {
  const psfc = res.surface.psfc;
  const profile = res.levels
    .filter((l) => l.t != null && Number.isFinite(l.p))
    // Isobaric levels BELOW the ground (p > psfc, e.g. the 1000 hPa level at
    // elevated terrain) carry model-extrapolated values — drop them, the
    // synthetic surface level below is the real anchor.
    .filter((l) => psfc == null || l.p <= psfc + 0.5)
    .map((l) => {
      const uv = l.u != null && l.v != null ? uvToDirSpd(l.u, l.v) : null;
      return {
        pres: l.p,
        hght: l.h,
        tmpc: l.t,
        dwpc: l.td,
        drct: uv ? uv.drct : null,
        sknt: uv ? uv.sknt : null,
      };
    })
    .sort((a, b) => b.pres - a.pres);

  const sfcHgtM = estimateSurfaceHeightM(res.levels, psfc);
  const sfc = res.surface;
  if (sfcHgtM != null && psfc != null && sfc.t2m != null) {
    const uv = sfc.u10 != null && sfc.v10 != null ? uvToDirSpd(sfc.u10, sfc.v10) : null;
    profile.unshift({
      pres: psfc,
      hght: sfcHgtM,
      tmpc: sfc.t2m,
      dwpc: sfc.td2m,
      drct: uv ? uv.drct : null,
      sknt: uv ? uv.sknt : null,
    });
    profile.sort((a, b) => b.pres - a.pres);
  }

  return { station: res.model.toUpperCase(), valid: res.runAt, profile };
}

/** Model levels (+ synthetic surface level) as skewt CleanLevels. */
export function modelCleanLevels(res: ModelSoundingOk): CleanLevel[] {
  const out: CleanLevel[] = [];
  for (const l of modelSoundingToRaob(res).profile) {
    if (l.tmpc == null) continue;
    out.push({
      pres: l.pres,
      hght: l.hght,
      tC: l.tmpc,
      tdC: l.dwpc,
      // drct/sknt → u/v round-trip (same convention as skewt.toUV).
      uKt: l.drct != null && l.sknt != null ? -l.sknt * Math.sin((l.drct * Math.PI) / 180) : null,
      vKt: l.drct != null && l.sknt != null ? -l.sknt * Math.cos((l.drct * Math.PI) / 180) : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------- kinematics

export interface ModelKinematics {
  /** 0–1 km storm-relative helicity, m²/s² (hodograph discrete form). */
  srh01: number | null;
  /** 0–3 km storm-relative helicity, m²/s². */
  srh03: number | null;
  /** 0–6 km bulk shear vector magnitude, kt. Null for shallow columns. */
  shear06Kt: number | null;
  /** Storm motion used for SRH (Bunkers RM when the column reaches 6 km,
   * otherwise the 0–3 km mean wind — flagged by `estimatedMotion`). */
  motion: { dir: number; spdKt: number } | null;
  /** True when SRH uses the mean-wind fallback storm motion. */
  estimatedMotion: boolean;
}

/**
 * Hodograph kinematics for a model sounding: 0–1/0–3 km SRH + 0–6 km shear,
 * computed by the same SHARPpy-validated wind-column machinery as observed
 * soundings. Bunkers RM needs a 6 km column; shallower profiles (HRRR tops
 * out near 500 hPa) fall back to the 0–3 km mean wind for SRH and report a
 * null 0–6 km shear (honest "—", never a fabricated number).
 */
export function modelKinematics(res: ModelSoundingOk): ModelKinematics {
  const levels = modelCleanLevels(res);
  const sfcHghtM = levels.find((l) => l.hght != null)?.hght ?? 0;
  const col = windColumn(levels, sfcHghtM);
  const rm = bunkersRightMover(col);
  const fallback = rm ? null : meanWind(col, 3000);
  const motion = rm ?? (fallback ? { uKt: fallback.u, vKt: fallback.v, dir: 0, spdKt: 0 } : null);
  let motionOut: ModelKinematics['motion'] = null;
  if (rm) motionOut = { dir: rm.dir, spdKt: rm.spdKt };
  else if (fallback) {
    const dir = (Math.atan2(-fallback.u, -fallback.v) * 180) / Math.PI;
    motionOut = { dir: (dir + 360) % 360, spdKt: Math.hypot(fallback.u, fallback.v) };
  }
  return {
    srh01: motion ? srh(col, { uKt: motion.uKt, vKt: motion.vKt }, 1000) : null,
    srh03: motion ? srh(col, { uKt: motion.uKt, vKt: motion.vKt }, 3000) : null,
    shear06Kt: bulkShear(col, 6000),
    motion: motionOut,
    estimatedMotion: rm == null && fallback != null,
  };
}

/**
 * Freezing level (m AMSL): lowest height where the temperature profile
 * crosses 0 °C, linearly interpolated between the bracketing levels. Null
 * when the column never crosses 0 °C (or heights are missing).
 */
export function freezingLevelM(levels: ModelSoundingLevel[]): number | null {
  const sorted = [...levels]
    .filter((l) => l.h != null && l.t != null)
    .sort((a, b) => (a.h as number) - (b.h as number));
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i];
    if ((l.t as number) === 0) return l.h;
    const n = sorted[i + 1];
    if (!n) break;
    if (((l.t as number) > 0 && (n.t as number) < 0) || ((l.t as number) < 0 && (n.t as number) > 0)) {
      const f = (0 - (l.t as number)) / ((n.t as number) - (l.t as number));
      return (l.h as number) + f * ((n.h as number) - (l.h as number));
    }
  }
  return null;
}

/** Short run label for the header ("2026-08-03T23:00:00.000Z" → "23Z"). */
export function msndRunHour(runAtIso: string): string {
  const h = new Date(runAtIso).getUTCHours();
  return Number.isFinite(h) ? `${String(h).padStart(2, '0')}Z` : '';
}
