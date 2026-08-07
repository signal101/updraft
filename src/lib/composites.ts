// composites.ts — composite severe-weather parameters (v12 Wave 3C), built
// on parcel.ts thermodynamics and the SHARPpy-validated skewt.ts wind-column
// kinematics. Every formulation is the published SPC mesoanalysis form,
// documented inline with its source.
//
// Implemented (sources):
//   - EHI 0–1 / 0–3: CAPE×SRH/160000 (Hart & Korotky 1991; Davies 1993).
//     MLCAPE × RM-relative SRH (modern SPC convention).
//   - SCP: effective-layer Supercell Composite Parameter, SPC mesoanalysis
//     form (Thompson, Edwards & Mead 2004; SPC help page):
//     SCP = (MUCAPE/1000 J/kg)·(ESRH/50 m²/s²)·(EBWD/20 m/s), with the EBWD
//     term = 0 for EBWD < 10 m/s, EBWD/20 for 10–20 m/s, and 1 for EBWD >
//     20 m/s. Only the right-mover (cyclonic) value is computed.
//   - STP: fixed-layer Significant Tornado Parameter with CIN
//     (Thompson/Edwards/Mead "Sig Tor (CIN)" form, SPC):
//     STP = (MLCAPE/1500)·(SRH01/150)·(6BWD/12 m/s)·((2000−MLLCL)/1000)·
//           ((150+MLCIN)/125); 6BWD term capped at 1.5 (≥18 m/s), LCL term
//     clamped 0–1 (1 below 1000 m, 0 above 2000 m), CIN term clamped 0–1
//     (1 above −50 J/kg, 0 below −200 J/kg).
//   - SHIP: Significant Hail Parameter (SPC help page; Miller 1972 heritage;
//     adjustments as documented by SPC and reproduced in the hail literature):
//     SHIP = MUCAPE·MR_mu·LR75·(−T500)·shear06 / 44,000,000 with MR_mu
//     (g/kg) clamped to [11, 13.6], T500 clamped to ≤ −5.5 °C, shear06 (m/s)
//     capped at 27 and SHIP = 0 below 7 m/s; post-multipliers: ×(MUCAPE/1300)
//     when MUCAPE < 1300 J/kg, ×(LR75/5.8) when LR75 < 5.8 °C/km,
//     ×(FRZL/2400) when the freezing level is below 2400 m AGL.
//   - BRN: Bulk Richardson Number, BRN = MLCAPE/(0.5·U²), U = magnitude of
//     the difference between the 0–6 km and 0–500 m mean winds (m/s)
//     (Weisman & Klemp 1982 layer-mean form).
//   - SHERBE: Severe Hazards in Environments with Reduced Buoyancy,
//     effective-shear version (Sherburn & Parker 2014):
//     SHERBE = (EBWD/27 m/s)·(LR03/5.2 °C/km)·(LR75/5.6 °C/km); any
//     non-positive term zeroes the product.
//   - VGP: Vorticity Generation Parameter (Rasmussen & Blanchard 1998),
//     VGP = mean 0–4 km shear rate (s⁻¹) × √MLCAPE — the tilting/stretching
//     rate approximation (m/s²).
//   - SigSVR: fixed-layer significant-severe composite (SPC "Significant
//     Severe (fixed)" — STP without the LCL/CIN terms):
//     SigSVR = (MLCAPE/1500)·(SRH01/150)·(6BWD/12 m/s), 6BWD term capped
//     at 1.5.
//
// Effective-layer machinery (Thompson et al. 2007):
//   - Effective inflow layer (EIL): contiguous lifted parcels from the ground
//     upward with CAPE ≥ 100 J/kg AND CIN ≥ −250 J/kg; the base is the first
//     qualifying level, the top the last contiguous qualifier.
//   - EBWD: bulk shear between the EIL base and 50% of the MU parcel's EL
//     height (the "lower half of the storm depth" rule).
//   - ESRH: storm-relative helicity integrated over the EIL with the Bunkers
//     right-mover motion (same discrete cross-product form as skewt.ts srh).
//
// EF2+ "ingredients": the Thompson/SPC conditional significant-tornado
// INGREDIENTS display — MLCAPE/1500, (2000−MLLCL)/1000, ESRH/150, EBWD/20,
// each normalized 0–1 (the STP normalization values). This is deliberately
// NOT a calibrated tornado probability: no logistic fit is implemented, so
// the UI labels it "ingredients".

import {
  KT,
  bulkShear,
  bunkersRightMover,
  interpLogP,
  interpWind,
  meanWind,
  srh,
  thetaEOfParcel,
  windColumn,
} from './skewt';
import type { WindLevel } from './skewt';
import { liftParcel } from './skewt';
import type { ThermoAnalysis } from './parcel';

// ------------------------------------------------------------- storm motions

export interface MotionVec {
  uKt: number;
  vKt: number;
  dir: number;
  spdKt: number;
}

export interface StormMotions {
  /** Bunkers right mover (null for shallow columns < 6 km). */
  rm: MotionVec | null;
  /** Bunkers left mover — RM mirrored about the 0–6 km mean wind. */
  lm: MotionVec | null;
  /** 0–6 km mean wind. */
  mw: MotionVec | null;
  /** Default storm motion used for SRH (Bunkers RM; mean-wind fallback). */
  sm: MotionVec | null;
  /** True when SM is the mean-wind fallback (column < 6 km). */
  smEstimated: boolean;
}

function dirSpd(uKt: number, vKt: number): { dir: number; spdKt: number } {
  const dir = (Math.atan2(-uKt, -vKt) * 180) / Math.PI;
  return { dir: (dir + 360) % 360, spdKt: Math.hypot(uKt, vKt) };
}

/** Storm motions for the hodograph markers + SRH (Bunkers et al. 2000). */
export function stormMotions(col: WindLevel[]): StormMotions {
  const rm = bunkersRightMover(col);
  const mw = meanWind(col, 6000);
  const mwVec = mw ? { uKt: mw.u, vKt: mw.v, ...dirSpd(mw.u, mw.v) } : null;
  if (!rm) {
    return { rm: null, lm: null, mw: mwVec, sm: mwVec, smEstimated: mwVec != null };
  }
  // LM = RM mirrored about the mean wind: deviant motion rides perpendicular
  // to the LEFT of the 0–6 km shear vector.
  const lmUV = mw ? { u: 2 * mw.u - rm.uKt, v: 2 * mw.v - rm.vKt } : null;
  return {
    rm,
    lm: lmUV ? { uKt: lmUV.u, vKt: lmUV.v, ...dirSpd(lmUV.u, lmUV.v) } : null,
    mw: mwVec,
    sm: rm,
    smEstimated: false,
  };
}

// ------------------------------------------------------------ effective layer

export interface EffectiveLayer {
  /** EIL base / top, m AGL. */
  baseAglM: number;
  topAglM: number;
  /** Effective bulk wind difference, kt (EIL base → 50% of MU EL height). */
  ebwdKt: number | null;
  /** Effective SRH over the EIL with the RM motion, m²/s². */
  esrh: number | null;
}

/** SRH (m²/s²) over [baseAglM, topAglM] — same SHARPpy-exact discrete
 * cross-product form as skewt.ts srh, generalized to a non-zero base. */
export function srhLayer(col: WindLevel[], c: { uKt: number; vKt: number }, baseAglM: number, topAglM: number): number | null {
  const lo = interpWind(col, baseAglM) ?? (baseAglM <= (col[0]?.agl ?? -1) ? { u: col[0].uKt, v: col[0].vKt } : null);
  const hi = interpWind(col, topAglM);
  if (!lo || !hi) return null;
  const cu = c.uKt * KT;
  const cv = c.vKt * KT;
  const pts: Array<{ u: number; v: number }> = [{ u: lo.u * KT - cu, v: lo.v * KT - cv }];
  for (const w of col) {
    if (w.agl <= baseAglM || w.agl >= topAglM) continue;
    pts.push({ u: w.uKt * KT - cu, v: w.vKt * KT - cv });
  }
  pts.push({ u: hi.u * KT - cu, v: hi.v * KT - cv });
  if (pts.length < 2) return null;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += pts[i + 1].u * pts[i].v - pts[i].u * pts[i + 1].v;
  }
  return total;
}

/**
 * Effective inflow layer (Thompson et al. 2007): contiguous parcels with
 * CAPE ≥ 100 J/kg and CIN ≥ −250 J/kg, scanned from the ground upward.
 * Null when no level qualifies.
 */
export function effectiveInflowLayer(t: ThermoAnalysis): { basePres: number; topPres: number; baseAglM: number; topAglM: number } | null {
  const sfc = t.levels[0];
  if (!sfc) return null;
  let started = false;
  let base: { pres: number; agl: number } | null = null;
  let top: { pres: number; agl: number } | null = null;
  for (const lv of t.levels) {
    if (lv.pres < sfc.pres - 300) break;
    if (lv.tdC == null) {
      if (started) break;
      continue;
    }
    const res = liftParcel(t.levels, lv.pres, lv.tC, lv.tdC);
    const qualifies = res.cape >= 100 && res.cin >= -250;
    if (!qualifies) {
      if (started) break; // first failure after the base closes the layer
      continue;
    }
    const agl = lv.hght != null ? lv.hght - t.sfcHghtM : 0;
    if (!started) {
      started = true;
      base = { pres: lv.pres, agl };
    }
    top = { pres: lv.pres, agl };
  }
  if (!base || !top) return null;
  return { basePres: base.pres, topPres: top.pres, baseAglM: Math.max(0, base.agl), topAglM: Math.max(0, top.agl) };
}

/** Full effective-layer diagnostics (EIL + EBWD + ESRH). Null without an EIL. */
export function effectiveLayer(t: ThermoAnalysis, col: WindLevel[], rm: MotionVec | null): EffectiveLayer | null {
  const eil = effectiveInflowLayer(t);
  if (!eil) return null;

  // EBWD: shear between the EIL base and 50% of the MU parcel's EL height
  // (Thompson et al. 2007 lower-half-of-storm-depth rule). The top wind is
  // clamped to the EIL top when the half-EL sits below it.
  let ebwdKt: number | null = null;
  const elAgl = t.mu?.elHghtM ?? null;
  if (elAgl != null && elAgl > 0) {
    const halfEl = Math.max(eil.baseAglM + 100, 0.5 * elAgl);
    const wLo = eil.baseAglM <= (col[0]?.agl ?? 0) && col.length > 0 ? { u: col[0].uKt, v: col[0].vKt } : interpWind(col, eil.baseAglM);
    const wHi = interpWind(col, halfEl);
    if (wLo && wHi) ebwdKt = Math.hypot(wHi.u - wLo.u, wHi.v - wLo.v);
  }

  const esrh = rm ? srhLayer(col, rm, eil.baseAglM, Math.max(eil.baseAglM + 1, eil.topAglM)) : null;
  return { baseAglM: eil.baseAglM, topAglM: eil.topAglM, ebwdKt, esrh };
}

// ----------------------------------------------------------------- composites

export interface CompositeAnalysis {
  ehi01: number | null;
  ehi03: number | null;
  scp: number | null;
  stp: number | null;
  ship: number | null;
  brn: number | null;
  sigSvr: number | null;
  sherbe: number | null;
  vgp: number | null;
  /** Effective-layer diagnostics (null when no parcel qualifies). */
  eil: EffectiveLayer | null;
  motions: StormMotions;
  /** 0–1 km streamwise-vorticity fraction, % (documented approximation). */
  streamwisePct: number | null;
  /** Thompson/SPC conditional sig-tor INGREDIENTS, each normalized 0–1.
   * NOT a calibrated probability (see the module header). */
  ef2Ingredients: { cape: number; lcl: number; esrh: number; ebwd: number } | null;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 0–1 km streamwise-vorticity percentage: the fraction of the 0–1 km
 * vorticity (relative to the storm motion) that is streamwise —
 * SRH01 / Σ|SR-wind|·|ΔV| over the same discrete segments, ×100. */
function streamwisePct(col: WindLevel[], c: { uKt: number; vKt: number }): number | null {
  const sfc = col.length > 0 ? { u: col[0].uKt, v: col[0].vKt } : null;
  const top = interpWind(col, 1000);
  if (!sfc || !top) return null;
  const cu = c.uKt;
  const cv = c.vKt;
  const pts: Array<{ u: number; v: number }> = [{ u: sfc.u - cu, v: sfc.v - cv }];
  for (const w of col) {
    if (w.agl <= 0 || w.agl >= 1000) continue;
    pts.push({ u: w.uKt - cu, v: w.vKt - cv });
  }
  pts.push({ u: top.u - cu, v: top.v - cv });
  let srhAbs = 0;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const cross = pts[i + 1].u * pts[i].v - pts[i].u * pts[i + 1].v; // kt²
    srhAbs += cross;
    // |V_SR × ΔV| upper bound for the same segment.
    const du = pts[i + 1].u - pts[i].u;
    const dv = pts[i + 1].v - pts[i].v;
    const srMag = (Math.hypot(pts[i].u, pts[i].v) + Math.hypot(pts[i + 1].u, pts[i + 1].v)) / 2;
    total += srMag * Math.hypot(du, dv);
  }
  if (total <= 0) return null;
  return Math.min(100, Math.max(-100, (srhAbs / total) * 100));
}

/** All composite parameters for a thermo analysis. */
export function composites(t: ThermoAnalysis): CompositeAnalysis {
  const col = windColumn(t.levels, t.sfcHghtM);
  const motions = stormMotions(col);
  const rm = motions.rm ?? motions.sm; // RM when available, else the SM fallback

  const srh01 = rm ? srh(col, rm, 1000) : null;
  const srh03 = rm ? srh(col, rm, 3000) : null;
  const bwd6Kt = bulkShear(col, 6000);
  const bwd6ms = bwd6Kt != null ? bwd6Kt * KT : null;

  const mlCape = t.ml?.cape ?? null;
  const mlCin = t.ml?.cin ?? null;
  const mlLclM = t.ml?.lclHghtM ?? null;
  const muCape = t.mu?.cape ?? null;

  const eil = effectiveLayer(t, col, motions.rm);
  const ebwdMs = eil?.ebwdKt != null ? eil.ebwdKt * KT : null;
  const esrh = eil?.esrh ?? null;

  // EHI (Hart & Korotky 1991): MLCAPE × SRH / 160000.
  const ehi01 = mlCape != null && srh01 != null ? (mlCape * srh01) / 160000 : null;
  const ehi03 = mlCape != null && srh03 != null ? (mlCape * srh03) / 160000 : null;

  // SCP (SPC effective-layer form): EBWD term 0 <10 m/s, /20 in 10–20, 1 >20.
  // Below the effective-inflow CAPE threshold (100 J/kg) there can be no EIL,
  // so SCP is honestly 0 rather than null.
  let scp: number | null = null;
  if (muCape != null && muCape < 100) {
    scp = 0;
  } else if (muCape != null && esrh != null && ebwdMs != null) {
    const ebwdTerm = ebwdMs < 10 ? 0 : ebwdMs > 20 ? 1 : ebwdMs / 20;
    scp = (muCape / 1000) * (esrh / 50) * ebwdTerm;
    if (scp < 0) scp = 0; // only cyclonic (right-mover) values are shown
  }

  // STP fixed-layer with CIN (Thompson/Edwards/Mead): 6BWD/12 capped 1.5.
  let stp: number | null = null;
  if (mlCape != null && mlCin != null && mlLclM != null && srh01 != null && bwd6ms != null) {
    const bwdTerm = Math.min(1.5, bwd6ms / 12);
    const lclTerm = clamp01((2000 - mlLclM) / 1000);
    const cinTerm = clamp01((150 + mlCin) / 125);
    stp = (mlCape / 1500) * (srh01 / 150) * bwdTerm * lclTerm * cinTerm;
    if (stp < 0) stp = 0;
  }

  // SHIP (SPC): clamps + post-multipliers documented in the module header.
  let ship: number | null = null;
  const t500 = interpLogP(t.levels, 500, (l) => l.tC);
  if (muCape != null && t.mu != null && t.lr75 != null && t500 != null && bwd6ms != null) {
    if (bwd6ms < 7) {
      ship = 0;
    } else {
      const mr = Math.min(13.6, Math.max(11, t.mu.mixrGkg));
      const t5 = Math.min(t500, -5.5);
      const shr = Math.min(27, bwd6ms);
      let v = (muCape * mr * t.lr75 * -t5 * shr) / 44_000_000;
      if (muCape < 1300) v *= muCape / 1300;
      if (t.lr75 < 5.8) v *= t.lr75 / 5.8;
      if (t.frzlAglM != null && t.frzlAglM < 2400) v *= Math.max(0, t.frzlAglM) / 2400;
      ship = Math.max(0, v);
    }
  }

  // BRN: MLCAPE / (0.5·U²), U = |0–6 km mean − 0–500 m mean| (m/s).
  let brn: number | null = null;
  const mw6 = meanWind(col, 6000);
  const mw0 = meanWind(col, 500);
  if (mlCape != null && mw6 && mw0) {
    const u = Math.hypot(mw6.u - mw0.u, mw6.v - mw0.v) * KT;
    if (u > 0.5) brn = mlCape / (0.5 * u * u);
  }

  // SigSVR: fixed-layer significant severe (STP without LCL/CIN terms).
  let sigSvr: number | null = null;
  if (mlCape != null && srh01 != null && bwd6ms != null) {
    sigSvr = Math.max(0, (mlCape / 1500) * (srh01 / 150) * Math.min(1.5, bwd6ms / 12));
  }

  // SHERBE (Sherburn & Parker 2014, effective-shear version).
  let sherbe: number | null = null;
  if (ebwdMs != null && t.lr03 != null && t.lr75 != null) {
    sherbe = Math.max(0, (ebwdMs / 27) * (t.lr03 / 5.2) * (t.lr75 / 5.6));
  }

  // VGP (Rasmussen & Blanchard 1998): 0–4 km mean shear rate × √MLCAPE.
  let vgp: number | null = null;
  const bwd4Kt = bulkShear(col, 4000);
  if (mlCape != null && mlCape > 0 && bwd4Kt != null) {
    const shearRate = (bwd4Kt * KT) / 4000; // s⁻¹
    vgp = shearRate * Math.sqrt(mlCape);
  }

  // EF2+ ingredients (Thompson/SPC normalization, NOT a probability).
  let ef2Ingredients: CompositeAnalysis['ef2Ingredients'] = null;
  if (mlCape != null && mlLclM != null) {
    ef2Ingredients = {
      cape: clamp01(mlCape / 1500),
      lcl: clamp01((2000 - mlLclM) / 1000),
      esrh: esrh != null ? clamp01(esrh / 150) : 0,
      ebwd: ebwdMs != null ? clamp01(ebwdMs / 20) : 0,
    };
  }

  return {
    ehi01,
    ehi03,
    scp,
    stp,
    ship,
    brn,
    sigSvr,
    sherbe,
    vgp,
    eil,
    motions,
    streamwisePct: rm ? streamwisePct(col, rm) : null,
    ef2Ingredients,
  };
}

// thetaEOfParcel is re-exported for consumers that build parcel sweeps.
export { thetaEOfParcel };
