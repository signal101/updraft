// parcel.ts — full parcel thermodynamics for point soundings (v12 Wave 3C).
// Builds on the SHARPpy-validated skewt.ts primitives (Bolton 1980 theta-e,
// moist adiabat bisection, virtual-temperature buoyancy) and extends them to
// the full WeatherFront-style parameter set: SB/ML/MU parcels with complete
// LCL/LFC/EL, low-level CAPE, DCAPE, lapse rates, PWAT, mean mixing ratio,
// layer RH, convective temperature, and wet-bulb-zero height.
//
// Equation / method notes (each implementation documents its source inline):
//   - Parcel ascent: pseudoadiabatic, virtual-temperature corrected; dry
//     adiabat below the Bolton (1980) analytic LCL, conserved Bolton eq. 38
//     saturated theta-e above (skewt.ts liftParcel/moistAscent).
//   - SB: surface parcel. ML: lowest-100 hPa mean mixing ratio + mean
//     potential temperature (skewt.ts mixedParcel). MU: max theta-e parcel
//     in the lowest 300 hPa (theta-e via skewt.ts thetaEOfParcel).
//   - Low-level CAPE: same virtual-temperature buoyancy as liftParcel,
//     integrated only over 0–3 km / 0–6 km AGL (ML parcel — the SPC
//     mesoanalysis "0-3 km MLCAPE" convention).
//   - DCAPE: Gilmore & Wicker (1998) / SPC mesoanalysis method — the
//     downdraft parcel starts at the level of minimum theta-e in the lowest
//     300 hPa, initially saturated with the mean mixing ratio of the lowest
//     100 hPa, and descends moist-adiabatically (conserved Bolton theta-e)
//     to the surface; DCAPE = accumulated negative buoyancy (J/kg, positive).
//   - Lapse rates: linear temperature differences over fixed AGL / isobaric
//     layers, °C/km.
//   - PWAT: Σ w̄·Δp/g over the dewpoint profile (same form as skewt.ts),
//     reported in inches (1 in = 25.4 mm).
//   - RH: derived from T/Td via Bolton (1980) saturation vapor pressure,
//     RH = 100·es(Td)/es(T); layer means are pressure-weighted.
//   - Convective temperature: CCL method — the surface temperature whose
//     dry adiabat passes through the convective condensation level (the
//     crossing of the surface mixing-ratio line with the T profile).
//   - Wet-bulb zero: Stull (2011) empirical wet-bulb temperature from T/RH
//     per level, lowest 0 °C crossing (documented approximation, valid for
//     typical tropospheric T/RH ranges).
//
// Surface anchoring: model profiles carry the synthetic 2 m surface level
// (msounding.ts modelSoundingToRaob) with a hypsometrically estimated
// ground height (± tens of metres on coarse grids); observed RAOB profiles
// carry the measured surface level. All AGL heights reference the lowest
// level with a height.

import {
  KT,
  bulkShear,
  cleanLevels,
  dewpointFromMixingRatio,
  dryAdiabat,
  interpLogP,
  interpWind,
  liftParcel,
  mixingRatio,
  mixedParcel,
  potentialTemperature,
  saturationVaporPressure,
  thetaESaturated,
  thetaEOfParcel,
  virtualTemperature,
  windColumn,
} from './skewt';

const G0 = 9.80665; // m/s² — mirrors skewt.ts G (private there)
import type { CleanLevel, ParcelPathPoint, ParcelResult } from './skewt';
import type { RaobProfile } from '../../contracts/raob';

// Re-exported so consumers only need parcel.ts + composites.ts.
export { cleanLevels };

/** A lifted parcel plus its origin level (for MU mixing ratio, SHIP, etc.). */
export interface FullParcel extends ParcelResult {
  /** Origin pressure, hPa. */
  pres: number;
  /** Origin temperature / dewpoint, °C. */
  tC: number;
  tdC: number;
  /** Origin mixing ratio, g/kg. */
  mixrGkg: number;
}

export interface ThermoAnalysis {
  levels: CleanLevel[];
  sfcPres: number;
  /** Reference ground height for AGL (lowest level with a height), m. */
  sfcHghtM: number;
  sb: FullParcel | null;
  ml: FullParcel | null;
  mu: FullParcel | null;
  /** 0–3 km ML CAPE, J/kg (null when heights are missing). */
  cape03: number | null;
  /** 0–6 km ML CAPE, J/kg. */
  cape06: number | null;
  /** Downdraft CAPE, J/kg (positive accumulation). */
  dcape: number | null;
  /** Lapse rates, °C/km: 0–3, 0–6, 2–6 km AGL and 850–500, 700–500 hPa. */
  lr03: number | null;
  lr06: number | null;
  lr26: number | null;
  lr85: number | null;
  lr75: number | null;
  /** Precipitable water, inches. */
  pwatIn: number | null;
  /** Mean mixing ratio of the lowest 100 hPa, g/kg. */
  meanMixrGkg: number | null;
  /** Pressure-weighted mean RH, %: 700–500 hPa (mid) / 850–700 hPa (low). */
  midRhPct: number | null;
  lowRhPct: number | null;
  /** Convective temperature (CCL method), °C. */
  convTempC: number | null;
  /** Wet-bulb-zero height, m AGL (Stull approximation). */
  wbzAglM: number | null;
  /** Freezing level, m AGL. */
  frzlAglM: number | null;
}

const PARCEL_STEP_HPA = 25;

/** Lift and tag a parcel; null when the origin dewpoint is missing. */
function liftFull(levels: CleanLevel[], p0: number, t0C: number, td0C: number | null): FullParcel | null {
  if (td0C == null) return null;
  const res = liftParcel(levels, p0, t0C, td0C);
  return { ...res, pres: p0, tC: t0C, tdC: td0C, mixrGkg: mixingRatio(td0C, p0) };
}

// --------------------------------------------------------------- low-level CAPE

/**
 * Buoyancy (m/s²) profile along a lifted parcel's path, evaluated on the
 * parcel's 25 hPa grid against the log-p-interpolated environment. Same
 * virtual-temperature correction as skewt.ts liftParcel.
 */
function buoyancyProfile(
  levels: CleanLevel[],
  parcel: FullParcel,
): Array<{ pres: number; zAglM: number; b: number }> {
  const out: Array<{ pres: number; zAglM: number; b: number }> = [];
  const sfcH = levels[0]?.hght ?? null;
  if (sfcH == null || parcel.lclPres == null) return out;
  const r0 = parcel.mixrGkg / 1000; // kg/kg below the LCL
  for (const pt of parcel.path) {
    const envT = interpLogP(levels, pt.pres, (l) => l.tC);
    const envTd = interpLogP(levels, pt.pres, (l) => l.tdC);
    const envZ = interpLogP(levels, pt.pres, (l) => l.hght);
    if (envT == null || envZ == null) continue;
    const rParcel = pt.pres >= parcel.lclPres ? r0 : mixingRatio(pt.tC, pt.pres) / 1000;
    const tvP = (pt.tC + 273.15) * (1 + 0.61 * rParcel);
    const tvE = virtualTemperature(envT, envTd, pt.pres);
    out.push({ pres: pt.pres, zAglM: envZ - sfcH, b: (G0 * (tvP - tvE)) / tvE });
  }
  return out;
}

/**
 * CAPE (J/kg) accumulated between the surface and `topAglM` — the positive
 * part of ∫ b dz over the low-level slice (trapezoidal on the parcel grid,
 * linear interpolation of b and z to the top boundary).
 */
export function capeBelowAgl(levels: CleanLevel[], parcel: FullParcel, topAglM: number): number | null {
  const prof = buoyancyProfile(levels, parcel);
  if (prof.length < 2) return null;
  let cape = 0;
  for (let i = 0; i < prof.length - 1; i++) {
    const a = prof[i];
    const b = prof[i + 1];
    if (a.zAglM >= topAglM) break;
    if (b.zAglM <= a.zAglM) continue;
    // Truncate the segment at the top boundary.
    const f = Math.min(1, (topAglM - a.zAglM) / (b.zAglM - a.zAglM));
    const bTop = a.b + f * (b.b - a.b);
    const dz = f * (b.zAglM - a.zAglM);
    const area = ((a.b + bTop) / 2) * dz;
    if (area > 0) cape += area;
  }
  return cape;
}

// -------------------------------------------------------------------- DCAPE

/**
 * Moist-adiabatic DESCENT: parcel temperature (°C) at pTo (> pFrom)
 * conserving the Bolton (1980) saturated theta-e of (pFrom, tFromC).
 * Bisection, bracketed between the start temperature and the dry adiabat.
 */
export function moistDescent(pFrom: number, tFromC: number, pTo: number): number {
  const target = thetaESaturated(tFromC, pFrom);
  let lo = tFromC - 1; // f(lo) < 0 — theta-e grows with T at fixed p
  let hi = dryAdiabat(potentialTemperature(tFromC, pFrom), pTo) + 2; // f(hi) > 0
  const f = (t: number) => thetaESaturated(t, pTo) - target;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/**
 * DCAPE (J/kg, positive) — Gilmore & Wicker (1998) / SPC mesoanalysis
 * method: the downdraft parcel starts at the level of minimum theta-e in
 * the lowest 300 hPa, initially SATURATED with the mean mixing ratio of the
 * lowest 100 hPa (capped at saturation), and descends moist-adiabatically
 * (conserved Bolton saturated theta-e) to the surface in 25 hPa steps.
 * DCAPE accumulates the negative virtual-temperature buoyancy over the
 * descent; water loading is ignored (standard approximation). Null when the
 * profile lacks moisture or heights.
 */
export function dcape(levels: CleanLevel[], meanMixrGkg: number | null): number | null {
  const sfc = levels[0];
  if (!sfc || sfc.hght == null || meanMixrGkg == null) return null;
  // Level of minimum theta-e in the lowest 300 hPa.
  let start: CleanLevel | null = null;
  let minThetaE = Infinity;
  for (const l of levels) {
    if (l.pres < sfc.pres - 300) break;
    if (l.tdC == null) continue;
    const te = thetaEOfParcel(l.tC, l.tdC, l.pres);
    if (te < minThetaE) {
      minThetaE = te;
      start = l;
    }
  }
  if (!start || start.hght == null) return null;

  // Saturated start at the min-theta-e level: downdraft parcel temperature =
  // the wet-bulb-ish temperature consistent with the mean low-level mixing
  // ratio, capped at the environmental temperature (cannot start warmer).
  const wSat = mixingRatio(start.tC, start.pres); // g/kg at saturation
  const wStart = Math.min(meanMixrGkg, wSat);
  let parcelTC = Math.min(start.tC, dewpointFromMixingRatio(wStart, start.pres));

  let total = 0;
  let prevP = start.pres;
  let prevZ: number | null = start.hght;
  let prevB: number | null = null;
  for (let p = start.pres + PARCEL_STEP_HPA; p <= sfc.pres; p += PARCEL_STEP_HPA) {
    parcelTC = moistDescent(prevP, parcelTC, p);
    const envT = interpLogP(levels, p, (l) => l.tC);
    const envTd = interpLogP(levels, p, (l) => l.tdC);
    const envZ = interpLogP(levels, p, (l) => l.hght);
    prevP = p;
    if (envT == null || envZ == null || prevZ == null) {
      prevZ = envZ ?? prevZ;
      prevB = null;
      continue;
    }
    const tvP = virtualTemperature(parcelTC, parcelTC, p); // saturated descent
    const tvE = virtualTemperature(envT, envTd, p);
    const b = (G0 * (tvP - tvE)) / tvE;
    if (prevB != null) {
      // Descending: dz = z_lo − z_hi > 0; negative buoyancy gives negative
      // area — DCAPE accumulates its magnitude (positive J/kg).
      const area = ((b + prevB) / 2) * (prevZ - envZ);
      if (area < 0) total += -area;
    }
    prevZ = envZ;
    prevB = b;
  }
  return total;
}

// --------------------------------------------------------------- lapse rates

/** Environmental temperature (°C) at a height (m AGL), height-interpolated. */
export function tempAtAgl(levels: CleanLevel[], sfcHghtM: number, aglM: number): number | null {
  const target = sfcHghtM + aglM;
  const zs = levels.filter((l) => l.hght != null).sort((a, b) => (a.hght as number) - (b.hght as number));
  if (zs.length === 0) return null;
  if (target <= (zs[0].hght as number)) return zs[0].tC;
  for (let i = 0; i < zs.length - 1; i++) {
    const a = zs[i];
    const b = zs[i + 1];
    if (target < (a.hght as number) || target > (b.hght as number)) continue;
    const f = (target - (a.hght as number)) / ((b.hght as number) - (a.hght as number));
    return a.tC + f * (b.tC - a.tC);
  }
  return null; // above the column
}

/** Lapse rate (°C/km) between two AGL heights. */
function lapseRateAgl(levels: CleanLevel[], sfcHghtM: number, loM: number, hiM: number): number | null {
  const tLo = tempAtAgl(levels, sfcHghtM, loM);
  const tHi = tempAtAgl(levels, sfcHghtM, hiM);
  if (tLo == null || tHi == null) return null;
  return ((tLo - tHi) / (hiM - loM)) * 1000;
}

/** Lapse rate (°C/km) between two isobaric levels. */
function lapseRateLayer(levels: CleanLevel[], pLo: number, pHi: number): number | null {
  const tLo = interpLogP(levels, pLo, (l) => l.tC);
  const zLo = interpLogP(levels, pLo, (l) => l.hght);
  const tHi = interpLogP(levels, pHi, (l) => l.tC);
  const zHi = interpLogP(levels, pHi, (l) => l.hght);
  if (tLo == null || zLo == null || tHi == null || zHi == null || zHi <= zLo) return null;
  return ((tLo - tHi) / (zHi - zLo)) * 1000;
}

// -------------------------------------------------------------- moisture stats

/** Precipitable water (inches): Σ w̄·Δp/g over the dewpoint profile. */
export function pwatIn(levels: CleanLevel[]): number | null {
  let total = 0;
  let used = 0;
  for (let i = 0; i < levels.length - 1; i++) {
    const a = levels[i];
    const b = levels[i + 1];
    if (a.tdC == null || b.tdC == null) continue;
    const wA = mixingRatio(a.tdC, a.pres) / 1000; // kg/kg
    const wB = mixingRatio(b.tdC, b.pres) / 1000;
    const dpPa = (a.pres - b.pres) * 100;
    if (dpPa <= 0) continue;
    total += (((wA + wB) / 2) * dpPa) / G0; // kg/m² == mm
    used++;
  }
  return used > 0 ? total / 25.4 : null;
}

/** Pressure-weighted mean mixing ratio (g/kg) over the lowest `depthHpa`. */
export function meanMixingRatio(levels: CleanLevel[], depthHpa = 100): number | null {
  const pSfc = levels[0]?.pres;
  if (pSfc == null) return null;
  const layer = levels.filter((l) => l.pres <= pSfc && l.pres >= pSfc - depthHpa && l.tdC != null);
  let num = 0;
  let den = 0;
  for (let i = 0; i < layer.length - 1; i++) {
    const a = layer[i];
    const b = layer[i + 1];
    const dp = a.pres - b.pres;
    if (dp <= 0) continue;
    num += ((mixingRatio(a.tdC as number, a.pres) + mixingRatio(b.tdC as number, b.pres)) / 2) * dp;
    den += dp;
  }
  if (den <= 0) {
    const l0 = layer[0];
    return l0 ? mixingRatio(l0.tdC as number, l0.pres) : null;
  }
  return num / den;
}

/** Relative humidity (%) from T/Td via Bolton (1980) saturation VP. */
export function rhFromTTd(tC: number, tdC: number): number {
  return Math.min(100, Math.max(0, (100 * saturationVaporPressure(tdC)) / saturationVaporPressure(tC)));
}

/** Pressure-weighted mean RH (%) over an isobaric layer (pLo > pHi, hPa). */
export function layerMeanRh(levels: CleanLevel[], pLo: number, pHi: number): number | null {
  const layer = levels.filter((l) => l.pres <= pLo && l.pres >= pHi && l.tdC != null);
  let num = 0;
  let den = 0;
  for (let i = 0; i < layer.length - 1; i++) {
    const a = layer[i];
    const b = layer[i + 1];
    const dp = a.pres - b.pres;
    if (dp <= 0) continue;
    num += ((rhFromTTd(a.tC, a.tdC as number) + rhFromTTd(b.tC, b.tdC as number)) / 2) * dp;
    den += dp;
  }
  if (den <= 0) {
    const l0 = layer[0];
    return l0 ? rhFromTTd(l0.tC, l0.tdC as number) : null;
  }
  return num / den;
}

// ----------------------------------------------------------- convT / WBZ / FRZL

/**
 * Convective temperature (°C), CCL approximation: find the convective
 * condensation level — the crossing of the surface mixing-ratio line with
 * the environmental temperature profile — then ride the dry adiabat through
 * the CCL back down to the surface pressure. Null when the profile never
 * crosses (deep moisture) or moisture data is missing.
 */
export function convectiveTemp(levels: CleanLevel[]): number | null {
  const sfc = levels[0];
  if (!sfc || sfc.tdC == null) return null;
  // Degenerate saturated boundary layer: the mixing-ratio line IS the
  // temperature trace, so no CCL crossing exists — convective temperature
  // is undefined rather than equal to the surface temperature.
  if (sfc.tdC >= sfc.tC - 0.5) return null;
  const w0 = mixingRatio(sfc.tdC, sfc.pres); // g/kg, conserved up the line
  for (let p = sfc.pres; p >= 300; p -= 5) {
    const envT = interpLogP(levels, p, (l) => l.tC);
    if (envT == null) return null; // above the data
    const lineT = dewpointFromMixingRatio(w0, p);
    if (lineT >= envT) {
      const thK = potentialTemperature(envT, p);
      return dryAdiabat(thK, sfc.pres);
    }
  }
  return null;
}

/**
 * Wet-bulb temperature (°C) at pressure p (hPa) from T/Td, via the standard
 * psychrometric equation es(Tw) = e + γp·(T − Tw) with the psychrometric
 * constant γp = (cp/(Lv·ε))·p ≈ 0.00066·p hPa/K and e = es(Td); solved by
 * bisection on [Td, T]. Exact in the saturated limit (Tw = T = Td).
 */
export function wetBulb(tC: number, tdC: number, p: number): number {
  const e = saturationVaporPressure(tdC);
  const gamma = 0.00066 * p;
  let lo = Math.min(tdC, tC);
  let hi = Math.max(tdC, tC);
  const f = (tw: number) => saturationVaporPressure(tw) - (e + gamma * (tC - tw));
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Lowest height (m AGL) where `pick` crosses 0 downward (e.g. Tw or T). */
function zeroCrossingAgl(levels: CleanLevel[], sfcHghtM: number, pick: (l: CleanLevel) => number | null): number | null {
  const zs = levels.filter((l) => l.hght != null && pick(l) != null).sort((a, b) => (a.hght as number) - (b.hght as number));
  for (let i = 0; i < zs.length; i++) {
    const l = zs[i];
    const v = pick(l) as number;
    if (v === 0) return (l.hght as number) - sfcHghtM;
    const n = zs[i + 1];
    if (!n) break;
    const nv = pick(n) as number;
    if ((v > 0 && nv < 0) || (v < 0 && nv > 0)) {
      const f = (0 - v) / (nv - v);
      return (l.hght as number) + f * ((n.hght as number) - (l.hght as number)) - sfcHghtM;
    }
  }
  return null;
}

// ------------------------------------------------------------------ top level

/**
 * Full thermodynamic analysis of a cleaned profile. Null when the profile
 * is too sparse (< 5 temperature levels) or the surface dewpoint is missing
 * (SB parcel anchors the analysis; ML/MU degrade independently).
 */
export function fullThermo(levels: CleanLevel[]): ThermoAnalysis | null {
  if (levels.length < 5) return null;
  const sfc = levels[0];
  const sfcHghtM = levels.find((l) => l.hght != null)?.hght ?? sfc.hght ?? 0;

  const sb = liftFull(levels, sfc.pres, sfc.tC, sfc.tdC);

  const mp = mixedParcel(levels, sfc.pres, 100);
  const ml = mp ? liftFull(levels, sfc.pres, mp.tC, mp.tdC) : null;

  // MU: max theta-e parcel in the lowest 300 hPa (full parcel kept).
  let mu: FullParcel | null = null;
  let bestThetaE = -Infinity;
  for (const lv of levels) {
    if (lv.pres < sfc.pres - 300) break;
    if (lv.tdC == null) continue;
    const te = thetaEOfParcel(lv.tC, lv.tdC, lv.pres);
    if (te > bestThetaE) {
      bestThetaE = te;
      mu = liftFull(levels, lv.pres, lv.tC, lv.tdC);
    }
  }

  const meanW = meanMixingRatio(levels, 100);

  return {
    levels,
    sfcPres: sfc.pres,
    sfcHghtM,
    sb,
    ml,
    mu,
    cape03: ml ? capeBelowAgl(levels, ml, 3000) : null,
    cape06: ml ? capeBelowAgl(levels, ml, 6000) : null,
    dcape: dcape(levels, meanW),
    lr03: lapseRateAgl(levels, sfcHghtM, 0, 3000),
    lr06: lapseRateAgl(levels, sfcHghtM, 0, 6000),
    lr26: lapseRateAgl(levels, sfcHghtM, 2000, 6000),
    lr85: lapseRateLayer(levels, 850, 500),
    lr75: lapseRateLayer(levels, 700, 500),
    pwatIn: pwatIn(levels),
    meanMixrGkg: meanW,
    midRhPct: layerMeanRh(levels, 700, 500),
    lowRhPct: layerMeanRh(levels, 850, 700),
    convTempC: convectiveTemp(levels),
    wbzAglM: zeroCrossingAgl(levels, sfcHghtM, (l) => (l.tdC == null ? null : wetBulb(l.tC, l.tdC, l.pres))),
    frzlAglM: zeroCrossingAgl(levels, sfcHghtM, (l) => l.tC),
  };
}

/** Convenience: RAOB profile → full thermo (cleans levels first). */
export function fullThermoFromRaob(profile: RaobProfile): ThermoAnalysis | null {
  return fullThermo(cleanLevels(profile.profile));
}

// ------------------------------------------------------------- kinematic extras
// Wind-column helpers needed by the parameter grid / composites, built on
// the validated skewt.ts machinery (re-exported types keep imports local).

/** Bulk shear magnitude (kt) between two AGL heights. */
export function shearBetweenKt(levels: CleanLevel[], sfcHghtM: number, baseAglM: number, topAglM: number): number | null {
  const col = windColumn(levels, sfcHghtM);
  if (col.length === 0) return null;
  // interpWind clamps below the first level and returns null above the top.
  const wLo = baseAglM <= 0 ? { u: col[0].uKt, v: col[0].vKt } : interpWind(col, baseAglM);
  const wHi = interpWind(col, topAglM);
  if (!wLo || !wHi) return null;
  return Math.hypot(wHi.u - wLo.u, wHi.v - wLo.v);
}

export { bulkShear, KT };
export type { CleanLevel, ParcelPathPoint };
