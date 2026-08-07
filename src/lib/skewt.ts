// skewt.ts — "mini-sharpPy in TypeScript": sounding thermodynamics and
// Skew-T / hodograph geometry. Zero dependencies; isomorphic (used by the
// Skew-T component and unit tests).
//
// Method notes
//   - Saturation vapor pressure: Bolton (1980) eq. 10.
//   - LCL: Bolton (1980) analytic (eq. 15/22) + Poisson pressure.
//   - Moist-adiabatic ascent: conserved Bolton (1980) eq. 38 saturated
//     equivalent potential temperature, solved by bisection on a ~25 hPa grid.
//   - CAPE/CIN: virtual-temperature buoyancy integrated over env heights.
//   - Storm motion: Bunkers-style right mover, standard approximation —
//     RM = M(0–6 km) + 7.5 m/s perpendicular to the RIGHT of the 0–6 km
//     shear vector S: RM = M + 7.5·(Sy, −Sx)/|S| (Bunkers et al. 2000).
//   - SRH: SHARPpy-exact discrete helicity Σ(u′₂·v′₁ − u′₁·v′₂) over native
//     wind levels with storm-relative winds (′ = V − RM, m/s), validated
//     against IEM sharppy srh_sfc_*km totals.

import type { RaobProfile, RaobProfileLevel } from '../../contracts/raob';

// ------------------------------------------------------------------ constants

const RD = 287.05; // J/(kg·K) dry-air gas constant
const CP = 1005.7; // J/(kg·K) dry-air specific heat
const KAPPA = RD / CP;
const G = 9.80665; // m/s²
const P0 = 1000; // hPa reference

export const SKEW_K = 30; // °C per log10 decade — skew factor
export const P_BOT = 1050; // hPa — bottom of plot
export const P_TOP = 100; // hPa — top of plot
export const SKEW_MIN = -55; // skewed-x coordinate range (°C-ish units) — wide
// enough that very cold upper-level dewpoints (~−80 °C at 150 hPa) stay on-plot
export const SKEW_MAX = 45;

// -------------------------------------------------------------- thermo helpers

/** Bolton (1980) saturation vapor pressure over water, hPa. */
export function saturationVaporPressure(tC: number): number {
  return 6.112 * Math.exp((17.67 * tC) / (tC + 243.5));
}

/** Saturation mixing ratio (g/kg) for dewpoint tdC at pressure p (hPa). */
export function mixingRatio(tdC: number, p: number): number {
  const e = Math.min(saturationVaporPressure(tdC), p * 0.99);
  return (621.97 * e) / (p - e);
}

/** Dewpoint (°C) at which the saturation mixing ratio is w (g/kg) at p. */
export function dewpointFromMixingRatio(w: number, p: number): number {
  const e = (w * p) / (621.97 + w);
  const ln = Math.log(e / 6.112);
  return (243.5 * ln) / (17.67 - ln);
}

/** Virtual temperature (K); falls back to T when dewpoint is missing. */
export function virtualTemperature(tC: number, tdC: number | null, p: number): number {
  const tK = tC + 273.15;
  if (tdC == null) return tK;
  const r = mixingRatio(tdC, p) / 1000; // kg/kg
  return tK * (1 + 0.61 * r);
}

/** Potential temperature (K). */
export function potentialTemperature(tC: number, p: number): number {
  return (tC + 273.15) * Math.pow(P0 / p, KAPPA);
}

/** Temperature (°C) on a dry adiabat of theta (K) at pressure p. */
export function dryAdiabat(thetaK: number, p: number): number {
  return thetaK * Math.pow(p / P0, KAPPA) - 273.15;
}

/**
 * Saturated equivalent potential temperature (K), Bolton (1980) eq. 38.
 * r in g/kg; the (3376/T − 2.54)·r·(1+0.81r) form with r in kg/kg.
 */
export function thetaESaturated(tC: number, p: number): number {
  const tK = tC + 273.15;
  const r = mixingRatio(tC, p) / 1000; // kg/kg
  return (
    tK * Math.pow(P0 / p, 0.2854 * (1 - 0.28 * r)) * Math.exp((3376 / tK - 2.54) * r * (1 + 0.81 * r))
  );
}

/** Bolton (1980) analytic LCL. Returns pressure (hPa) and temperature (°C). */
export function lcl(tC: number, tdC: number, p: number): { pres: number; tC: number } {
  const tK = tC + 273.15;
  const tdK = tdC + 273.15;
  const tLclK = 1 / (1 / (tdK - 56) + Math.log(tK / tdK) / 800) + 56;
  const pLcl = p * Math.pow(tLclK / tK, 1 / KAPPA);
  return { pres: pLcl, tC: tLclK - 273.15 };
}

/**
 * Parcel temperature (°C) on a moist adiabat: the saturated ascent from
 * (pFrom, tFromC) conserving Bolton theta-e. Bisection; `guessC` (typically
 * the previous 25 hPa step's solution) seeds the bracket.
 */
export function moistAscent(pFrom: number, tFromC: number, pTo: number, guessC?: number): number {
  const target = thetaESaturated(tFromC, pFrom);
  // Bracket around the guess: saturated parcel cools with height, and the
  // moist adiabat always sits between the dry adiabat (cold) and the start
  // temperature (warm).
  const dry = tFromC * Math.pow(pTo / pFrom, KAPPA) - 0.001;
  let lo = Math.min(guessC ?? dry, dry) - 2;
  let hi = tFromC + 1;
  const f = (t: number) => thetaESaturated(t, pTo) - target;
  // Widen the cold side if the guess was too warm.
  while (f(lo) > 0 && lo > -150) lo -= 5;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

// --------------------------------------------------------------- data cleaning

export interface CleanLevel {
  pres: number;
  hght: number | null;
  tC: number;
  tdC: number | null;
  uKt: number | null; // +east
  vKt: number | null; // +north
}

function toUV(drct: number, sknt: number): { u: number; v: number } {
  const rad = (drct * Math.PI) / 180;
  return { u: -sknt * Math.sin(rad), v: -sknt * Math.cos(rad) };
}

/**
 * Levels with a valid temperature, sorted by descending pressure, de-duped.
 * Heights/winds stay nullable; nulls are common at sounding bounds.
 */
export function cleanLevels(profile: RaobProfileLevel[]): CleanLevel[] {
  const out: CleanLevel[] = [];
  for (const l of profile) {
    if (l.pres == null || l.tmpc == null || !isFinite(l.pres) || !isFinite(l.tmpc)) continue;
    const uv = l.drct != null && l.sknt != null ? toUV(l.drct, l.sknt) : null;
    out.push({
      pres: l.pres,
      hght: l.hght != null && isFinite(l.hght) ? l.hght : null,
      tC: l.tmpc,
      tdC: l.dwpc != null && isFinite(l.dwpc) ? l.dwpc : null,
      uKt: uv ? uv.u : null,
      vKt: uv ? uv.v : null,
    });
  }
  out.sort((a, b) => b.pres - a.pres);
  return out.filter((l, i) => i === 0 || l.pres < out[i - 1].pres);
}

/** Log-pressure interpolation of a level field; null outside the data range. */
export function interpLogP(levels: CleanLevel[], pres: number, pick: (l: CleanLevel) => number | null): number | null {
  const x = Math.log(pres);
  for (let i = 0; i < levels.length - 1; i++) {
    const a = levels[i];
    const b = levels[i + 1]; // a.pres > b.pres
    if (pres > a.pres || pres < b.pres) continue;
    const va = pick(a);
    const vb = pick(b);
    if (va == null || vb == null) return null;
    const t = (x - Math.log(a.pres)) / (Math.log(b.pres) - Math.log(a.pres));
    return va + t * (vb - va);
  }
  const edge = levels[0]?.pres === pres ? levels[0] : levels[levels.length - 1]?.pres === pres ? levels[levels.length - 1] : null;
  return edge ? pick(edge) : null;
}

// ------------------------------------------------------------------- analysis

export interface ParcelPathPoint {
  pres: number;
  tC: number;
}

export interface ParcelResult {
  cape: number; // J/kg
  cin: number; // J/kg (≤ 0)
  lclPres: number | null;
  lclHghtM: number | null; // m AGL
  lfcPres: number | null;
  lfcHghtM: number | null;
  elPres: number | null;
  elHghtM: number | null;
  path: ParcelPathPoint[]; // parcel T from surface to top of integration
}

export interface SoundingAnalysis {
  levels: CleanLevel[];
  sfcPres: number;
  sfcHghtM: number; // reference height for AGL (lowest level with a height)
  sb: ParcelResult;
  ml: { cape: number; cin: number };
  mu: { cape: number; cin: number; pres: number | null };
  shear01Kt: number | null;
  shear06Kt: number | null;
  srh01: number | null; // m²/s², right-mover-relative
  srh03: number | null;
  bunkersRM: { dir: number; spdKt: number } | null;
  pwatMm: number | null;
}

const PARCEL_STEP_HPA = 25;
const PARCEL_TOP_HPA = 100;

/** Lift a parcel from (p0, t0C, td0C); integrate buoyancy against the env. */
export function liftParcel(levels: CleanLevel[], p0: number, t0C: number, td0C: number): ParcelResult {
  const l = lcl(t0C, td0C, p0);
  const r0 = mixingRatio(td0C, p0) / 1000; // kg/kg, conserved below the LCL
  const theta0K = potentialTemperature(t0C, p0);

  const path: ParcelPathPoint[] = [];
  let parcelTC = t0C;
  let cape = 0;
  let cin = 0;
  let lfcPres: number | null = null;
  let lfcHghtM: number | null = null;
  let elPres: number | null = null;
  let elHghtM: number | null = null;
  let prevZ: number | null = null;
  let prevB: number | null = null;
  let prevP = p0;
  const lclHght = interpLogP(levels, l.pres, (lv) => lv.hght);
  const sfcHght = levels[0]?.hght ?? null;

  for (let p = p0; p >= PARCEL_TOP_HPA; p -= PARCEL_STEP_HPA) {
    if (p >= l.pres) {
      parcelTC = dryAdiabat(theta0K, p);
    } else if (prevP >= l.pres) {
      // First step across the LCL: seed from the LCL point itself.
      parcelTC = moistAscent(l.pres, l.tC, p, l.tC);
    } else {
      parcelTC = moistAscent(prevP, parcelTC, p, parcelTC);
    }
    path.push({ pres: p, tC: parcelTC });

    const envT = interpLogP(levels, p, (lv) => lv.tC);
    const envTd = interpLogP(levels, p, (lv) => lv.tdC);
    const envZ = interpLogP(levels, p, (lv) => lv.hght);
    prevP = p;
    if (envT == null || envZ == null || prevZ == null) {
      prevZ = envZ ?? prevZ;
      prevB = null;
      continue;
    }
    const rParcel = p >= l.pres ? r0 : mixingRatio(parcelTC, p) / 1000;
    const tvP = (parcelTC + 273.15) * (1 + 0.61 * rParcel);
    const tvE = virtualTemperature(envT, envTd, p);
    const b = (G * (tvP - tvE)) / tvE; // m/s² buoyancy
    if (prevB != null) {
      const dz = envZ - prevZ;
      const area = ((b + prevB) / 2) * dz;
      if (area > 0) {
        cape += area;
        if (p < l.pres && lfcPres == null) {
          lfcPres = p;
          lfcHghtM = envZ - (sfcHght ?? envZ);
        }
      } else if (lfcPres == null) {
        cin += area;
      }
      if (b > 0 && lfcPres != null) {
        elPres = p;
        elHghtM = envZ - (sfcHght ?? envZ);
      }
    }
    prevZ = envZ;
    prevB = b;
  }

  return {
    cape,
    cin,
    lclPres: l.pres,
    lclHghtM: lclHght != null && sfcHght != null ? lclHght - sfcHght : null,
    lfcPres,
    lfcHghtM,
    elPres,
    elHghtM,
    path,
  };
}

/** Mean mixed layer: pressure-weighted theta (K) and mixing ratio (g/kg).
 * Exported (v12 Wave 3C) so parcel.ts builds the ML parcel without
 * duplicating the mixing math. */
export function mixedParcel(levels: CleanLevel[], pSfc: number, depthHpa: number): { tC: number; tdC: number } | null {
  const layer = levels.filter((l) => l.pres <= pSfc && l.pres >= pSfc - depthHpa && l.tdC != null);
  if (layer.length === 0) return null;
  let numTh = 0;
  let numW = 0;
  let den = 0;
  for (let i = 0; i < layer.length - 1; i++) {
    const a = layer[i];
    const b = layer[i + 1];
    const dp = a.pres - b.pres;
    if (dp <= 0) continue;
    const th = (potentialTemperature(a.tC, a.pres) + potentialTemperature(b.tC, b.pres)) / 2;
    const w = (mixingRatio(a.tdC as number, a.pres) + mixingRatio(b.tdC as number, b.pres)) / 2;
    numTh += th * dp;
    numW += w * dp;
    den += dp;
  }
  if (den <= 0) {
    const l0 = layer[0];
    return { tC: l0.tC, tdC: l0.tdC as number };
  }
  const thK = numTh / den;
  const wGkg = numW / den;
  return { tC: dryAdiabat(thK, pSfc), tdC: dewpointFromMixingRatio(wGkg, pSfc) };
}

// ---------------------------------------------------------------------- winds

export interface WindLevel {
  agl: number; // m above surface
  uKt: number;
  vKt: number;
}

// windColumn/interpWind/bulkShear/meanWind/bunkersRightMover/srh are exported
// (v11 Wave 1D) so the model point-sounding path (src/lib/msounding.ts) can
// run the SAME validated hodograph kinematics on gridded profiles instead of
// duplicating them. Physics unchanged.
export function windColumn(levels: CleanLevel[], sfcHghtM: number): WindLevel[] {
  return levels
    .filter((l) => l.hght != null && l.uKt != null && l.vKt != null)
    .map((l) => ({ agl: (l.hght as number) - sfcHghtM, uKt: l.uKt as number, vKt: l.vKt as number }))
    .filter((w) => w.agl >= -50)
    .sort((a, b) => a.agl - b.agl);
}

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

/** Bulk shear magnitude (kt) between the surface and `agl` meters AGL. */
export function bulkShear(col: WindLevel[], agl: number): number | null {
  const sfc = col.length > 0 ? { u: col[0].uKt, v: col[0].vKt } : null;
  const top = interpWind(col, agl);
  if (!sfc || !top) return null;
  return Math.hypot(top.u - sfc.u, top.v - sfc.v);
}

/** Height-weighted mean wind (kt) over 0..topAgl. */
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
 * Bunkers-style right-mover storm motion (kt), standard approximation:
 * RM = M + 7.5 m/s · (Sy, −Sx)/|S|, where M is the 0–6 km mean wind and S the
 * 0–6 km shear vector — the deviant motion rides perpendicular to the RIGHT
 * of the shear (Bunkers et al. 2000). 7.5 m/s ≈ 14.6 kt.
 */
export function bunkersRightMover(col: WindLevel[]): { uKt: number; vKt: number; dir: number; spdKt: number } | null {
  const sfc = col.length > 0 ? { u: col[0].uKt, v: col[0].vKt } : null;
  const top = interpWind(col, 6000);
  const mean = meanWind(col, 6000);
  if (!sfc || !top || !mean) return null;
  const sx = top.u - sfc.u;
  const sy = top.v - sfc.v;
  const mag = Math.hypot(sx, sy);
  if (mag < 1e-6) return { uKt: mean.u, vKt: mean.v, dir: 0, spdKt: 0 };
  const devKt = 7.5 / 0.514444; // 7.5 m/s in kt
  const uKt = mean.u + (devKt * sy) / mag;
  const vKt = mean.v + (devKt * -sx) / mag;
  const spdKt = Math.hypot(uKt, vKt);
  const dir = (Math.atan2(-uKt, -vKt) * 180) / Math.PI;
  return { uKt, vKt, dir: (dir + 360) % 360, spdKt };
}

/**
 * Storm-relative helicity (m²/s²) over 0..topAgl for storm motion c (kt).
 * SHARPpy-exact discrete form (winds.helicity, exact=True): on the native
 * wind levels (plus interpolated endpoints), with storm-relative u′/v′ in
 * m/s, layer contribution = u′₂·v′₁ − u′₁·v′₂ (upper × lower cross product).
 * Veering-with-height profiles score positive. Validated against IEM
 * sharppy srh_sfc_*km totals for KOUN 2026-07-30 00Z and 2026-08-03 12Z.
 */
export function srh(col: WindLevel[], c: { uKt: number; vKt: number }, topAgl: number): number | null {
  const sfc = interpWind(col, 0);
  const top = interpWind(col, topAgl);
  if (!sfc || !top) return null;
  const cu = c.uKt * KT;
  const cv = c.vKt * KT;
  const pts: Array<{ u: number; v: number }> = [{ u: sfc.u * KT - cu, v: sfc.v * KT - cv }];
  for (const w of col) {
    if (w.agl <= 0 || w.agl >= topAgl) continue;
    pts.push({ u: w.uKt * KT - cu, v: w.vKt * KT - cv });
  }
  pts.push({ u: top.u * KT - cu, v: top.v * KT - cv });
  if (pts.length < 2) return null;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += pts[i + 1].u * pts[i].v - pts[i].u * pts[i + 1].v;
  }
  return total;
}

/** Precipitable water (mm) from the dewpoint profile: Σ w̄·Δp/g. */
function pwat(levels: CleanLevel[]): number | null {
  let total = 0;
  let used = 0;
  for (let i = 0; i < levels.length - 1; i++) {
    const a = levels[i];
    const b = levels[i + 1];
    if (a.tdC == null || b.tdC == null) continue;
    const wA = mixingRatio(a.tdC, a.pres) / 1000; // kg/kg
    const wB = mixingRatio(b.tdC, b.pres) / 1000;
    const dpPa = (a.pres - b.pres) * 100; // hPa → Pa
    if (dpPa <= 0) continue;
    total += (((wA + wB) / 2) * dpPa) / G; // kg/m² == mm
    used++;
  }
  return used > 0 ? total : null;
}

/** Full sounding analysis: parcels, indices, storm motion. Null if too sparse. */
export function analyzeSounding(profile: RaobProfile): SoundingAnalysis | null {
  const levels = cleanLevels(profile.profile);
  if (levels.length < 5) return null;
  const sfc = levels[0];
  if (sfc.tdC == null) return null;
  const sfcHghtM =
    levels.find((l) => l.hght != null)?.hght ??
    sfc.hght ??
    0;

  const sb = liftParcel(levels, sfc.pres, sfc.tC, sfc.tdC);

  const mp = mixedParcel(levels, sfc.pres, 100);
  const ml = mp ? liftParcel(levels, sfc.pres, mp.tC, mp.tdC) : { cape: 0, cin: 0 };

  // MU: max-theta-e parcel in the lowest 300 hPa.
  let mu = { cape: 0, cin: 0, pres: null as number | null };
  let bestThetaE = -Infinity;
  for (const lv of levels) {
    if (lv.pres < sfc.pres - 300) break;
    if (lv.tdC == null) continue;
    const te = thetaEOfParcel(lv.tC, lv.tdC, lv.pres);
    if (te > bestThetaE) {
      bestThetaE = te;
      const res = liftParcel(levels, lv.pres, lv.tC, lv.tdC);
      mu = { cape: res.cape, cin: res.cin, pres: lv.pres };
    }
  }

  const col = windColumn(levels, sfcHghtM);
  const rm = bunkersRightMover(col);

  return {
    levels,
    sfcPres: sfc.pres,
    sfcHghtM,
    sb,
    ml: { cape: ml.cape, cin: ml.cin },
    mu,
    shear01Kt: bulkShear(col, 1000),
    shear06Kt: bulkShear(col, 6000),
    srh01: rm ? srh(col, rm, 1000) : null,
    srh03: rm ? srh(col, rm, 3000) : null,
    bunkersRM: rm ? { dir: rm.dir, spdKt: rm.spdKt } : null,
    pwatMm: pwat(levels),
  };
}

/** Theta-e (K) of an unsaturated parcel = saturated theta-e at its LCL. */
export function thetaEOfParcel(tC: number, tdC: number, p: number): number {
  const l = lcl(tC, tdC, p);
  return thetaESaturated(l.tC, l.pres);
}

// ------------------------------------------------------------------ geometry

export interface PlotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Skewed x-coordinate: x = T − SKEW_K·log10(p/P_BOT). */
export function skewCoord(tC: number, pres: number): number {
  return tC - SKEW_K * Math.log10(pres / P_BOT);
}

/** Map (T °C, p hPa) into plot pixels. */
export function toXY(tC: number, pres: number, rect: PlotRect): Point {
  const sx = skewCoord(tC, pres);
  const fx = (sx - SKEW_MIN) / (SKEW_MAX - SKEW_MIN);
  const fy = Math.log(pres / P_BOT) / Math.log(P_TOP / P_BOT);
  return { x: rect.x + fx * rect.width, y: rect.y + fy * rect.height };
}

/** Inverse of toXY at a given pressure: screen x → temperature. */
export function xToT(x: number, pres: number, rect: PlotRect): number {
  const fx = (x - rect.x) / rect.width;
  return SKEW_MIN + fx * (SKEW_MAX - SKEW_MIN) + SKEW_K * Math.log10(pres / P_BOT);
}

function pathFrom(points: Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

/** Clip helper: only emit points inside the pressure range of the plot. */
function pressurePath(presT: Array<{ pres: number; tC: number }>, rect: PlotRect): string {
  const pts = presT
    .filter((pt) => pt.pres <= P_BOT && pt.pres >= P_TOP)
    .map((pt) => toXY(pt.tC, pt.pres, rect));
  return pts.length > 1 ? pathFrom(pts) : '';
}

/** Vertical isotherm gridline for tC (tilted up-right by the skew). */
export function isothermPath(tC: number, rect: PlotRect): string {
  return pathFrom([toXY(tC, P_BOT, rect), toXY(tC, P_TOP, rect)]);
}

/** Horizontal isobar gridline. */
export function isobarPath(pres: number, rect: PlotRect): string {
  const y = toXY(0, pres, rect).y;
  return pathFrom([
    { x: rect.x, y },
    { x: rect.x + rect.width, y },
  ]);
}

/** Dry adiabat through (tC at `atPres` hPa); sampled every ~25 hPa. */
export function dryAdiabatPath(tC: number, atPres: number, rect: PlotRect): string {
  const thK = potentialTemperature(tC, atPres);
  const pts: Array<{ pres: number; tC: number }> = [];
  for (let p = P_BOT; p >= P_TOP; p -= 25) pts.push({ pres: p, tC: dryAdiabat(thK, p) });
  return pressurePath(pts, rect);
}

/** Constant mixing-ratio line (g/kg): dewpoint trace of w at each pressure. */
export function mixingRatioPath(wGkg: number, rect: PlotRect): string {
  const pts: Array<{ pres: number; tC: number }> = [];
  for (let p = P_BOT; p >= P_TOP; p -= 25) pts.push({ pres: p, tC: dewpointFromMixingRatio(wGkg, p) });
  return pressurePath(pts, rect);
}

/** Environmental T or Td trace. */
export function tracePath(levels: CleanLevel[], field: 'tC' | 'tdC', rect: PlotRect): string {
  return pressurePath(
    levels
      .map((l) => ({ pres: l.pres, tC: l[field] }))
      .filter((pt): pt is { pres: number; tC: number } => pt.tC != null),
    rect,
  );
}

/** SB parcel trace path. */
export function parcelPath(path: ParcelPathPoint[], rect: PlotRect): string {
  return pressurePath(path, rect);
}

/**
 * Soft-fill area between the parcel path and the environmental T trace,
 * between pHi and pLo (hPa). Used for CAPE (LFC→EL) and CIN (sfc→LFC).
 * Returns '' when the band is empty.
 */
export function areaBetweenPath(
  parcel: ParcelPathPoint[],
  levels: CleanLevel[],
  pHi: number,
  pLo: number,
  rect: PlotRect,
): string {
  const band = parcel.filter((pt) => pt.pres <= pHi && pt.pres >= pLo);
  if (band.length < 2) return '';
  const fwd = band.map((pt) => toXY(pt.tC, pt.pres, rect));
  const env: Point[] = [];
  for (let i = band.length - 1; i >= 0; i--) {
    const t = interpLogP(levels, band[i].pres, (l) => l.tC);
    if (t == null) return '';
    env.push(toXY(t, band[i].pres, rect));
  }
  return `${pathFrom(fwd)} ${env.map((p) => `L${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')} Z`;
}

// ------------------------------------------------------------------ wind barbs

export interface BarbSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface WindBarb {
  staff: BarbSegment;
  feathers: BarbSegment[];
  pennants: Array<[Point, Point, Point]>;
  calm: boolean;
}

const KT = 0.514444; // m/s per kt (exported conversions use this)
export { KT };

/**
 * Wind barb geometry at (x, y): the staff points INTO the wind (toward the
 * direction the wind comes FROM), feathers on the tail (upwind) end.
 * Convention: north wind → staff points up; feathers on the left of the staff
 * when looking downwind (NH).
 */
export function windBarb(x: number, y: number, drct: number, sknt: number, len = 26): WindBarb {
  if (sknt < 2.5) return { staff: { x1: x, y1: y, x2: x, y2: y }, feathers: [], pennants: [], calm: true };
  const rad = (drct * Math.PI) / 180;
  const dx = Math.sin(rad); // unit vector toward where wind comes FROM
  const dy = -Math.cos(rad);
  const x2 = x + dx * len;
  const y2 = y + dy * len;
  // Feather direction: rotate staff direction +60° (left of downwind, NH).
  const fAng = Math.atan2(dy, dx) + (120 * Math.PI) / 180;
  const fdx = Math.cos(fAng);
  const fdy = Math.sin(fAng);

  const feathers: BarbSegment[] = [];
  const pennants: Array<[Point, Point, Point]> = [];
  let remaining = Math.round(sknt / 2.5) * 2.5;
  let pos = 1; // fraction along staff from the far (tail) end
  // Pennants (50 kt) first, then full (10 kt), then half (5 kt).
  while (remaining >= 50) {
    const bx = x + dx * len * pos;
    const by = y + dy * len * pos;
    const tx = x + dx * len * (pos - 0.16);
    const ty = y + dy * len * (pos - 0.16);
    pennants.push([
      { x: bx, y: by },
      { x: bx + fdx * len * 0.4, y: by + fdy * len * 0.4 },
      { x: tx, y: ty },
    ]);
    pos -= 0.16;
    remaining -= 50;
  }
  while (remaining >= 10) {
    const bx = x + dx * len * pos;
    const by = y + dy * len * pos;
    feathers.push({ x1: bx, y1: by, x2: bx + fdx * len * 0.4, y2: by + fdy * len * 0.4 });
    pos -= 0.12;
    remaining -= 10;
  }
  if (remaining >= 5) {
    const bx = x + dx * len * pos;
    const by = y + dy * len * pos;
    feathers.push({ x1: bx, y1: by, x2: bx + fdx * len * 0.2, y2: by + fdy * len * 0.2 });
  }
  return { staff: { x1: x, y1: y, x2, y2 }, feathers, pennants, calm: false };
}

// ------------------------------------------------------------------ hodograph

export const HODO_RINGS_KT = [20, 40, 60] as const;

export interface HodoTransform {
  cx: number;
  cy: number;
  pxPerKt: number;
  toXY: (uKt: number, vKt: number) => Point;
}

/** Hodograph transform: u east → +x, v north → +y (screen y flipped). */
export function hodoTransform(rect: PlotRect, maxKt = 70): HodoTransform {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const pxPerKt = (Math.min(rect.width, rect.height) / 2 - 6) / maxKt;
  return { cx, cy, pxPerKt, toXY: (u, v) => ({ x: cx + u * pxPerKt, y: cy - v * pxPerKt }) };
}

/** Hodograph trace points with AGL tags for segment coloring. */
export function hodoTrace(
  levels: CleanLevel[],
  sfcHghtM: number,
  t: HodoTransform,
): Array<{ p: Point; agl: number }> {
  return windColumn(levels, sfcHghtM)
    .filter((w) => w.agl <= 12000)
    .map((w) => ({ p: t.toXY(w.uKt, w.vKt), agl: w.agl }));
}
