// KDP (specific differential phase, °/km) derived from the PHI (differential
// phase) moment — the standard WSR-88D approach (WDTB dual-pol principles /
// NWS algorithm description): unwrap ΦDP along the radial, then KDP is HALF
// the range slope of a least-squares line fit over a window of gates
// centered on each gate (ΦDP is a two-way phase). Window width is adaptive:
// 9 gates where the co-located reflectivity ≥ 40 dBZ, 25 gates otherwise
// (more smoothing in weak echo), matching the operational algorithm.
//
// Quality control: a gate only gets KDP when at least half the fit window's
// gates carry valid PHI (below-threshold and range-folded gates break the
// fit); the co-located REF gate decides the window class but is not
// otherwise required. Derived values are clamped to a sane ±20 °/km band —
// beyond that the fit is noise, not physics.

import type { L2Cut } from "./decoder";
import { momentValue } from "./decoder";

/** Least-squares slope of y vs x (x = gate index 0..n-1 of the window). */
export function lsSlope(y: number[]): number {
  const n = y.length;
  if (n < 2) return Number.NaN;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += y[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (y[i] - my);
    den += (i - mx) * (i - mx);
  }
  return den === 0 ? Number.NaN : num / den;
}

/** Unwrap a PHI radial in place of jumps > 180° (phase wraps at ±180/360
 * depending on the RDA scaling). Nulls (nodata) pass through untouched and
 * do not disturb the running offset. */
export function unwrapPhase(phi: Array<number | null>): Array<number | null> {
  const out: Array<number | null> = new Array(phi.length);
  let offset = 0;
  let prev: number | null = null;
  for (let i = 0; i < phi.length; i++) {
    const v = phi[i];
    if (v === null) {
      out[i] = null;
      continue;
    }
    if (prev !== null) {
      let d = v + offset - prev;
      while (d > 180) {
        offset -= 360;
        d -= 360;
      }
      while (d < -180) {
        offset += 360;
        d += 360;
      }
    }
    out[i] = v + offset;
    prev = v + offset;
  }
  return out;
}

export const KDP_STRONG_DBZ = 40;
export const KDP_WINDOW_STRONG = 9;
export const KDP_WINDOW_WEAK = 25;
/** QC: correlation-coefficient floor for "meteorological" gates. */
export const KDP_RHO_MIN = 0.9;
/** Running-mean smoothing of unwrapped ΦDP before differentiation. */
export const KDP_SMOOTH_GATES = 9;
/** Sane physics band for the derived product (°/km). */
export const KDP_CLAMP = 20;

/** KDP for one radial. `phi` = differential phase (deg, may contain nulls);
 * `ref` = co-located reflectivity (dBZ, may contain nulls, may be omitted →
 * weak window everywhere); `gateSpacingM` = gate spacing. Returns one
 * °/km value (or null) per gate. */
export function deriveKdpRadial(
  phi: Array<number | null>,
  gateSpacingM: number,
  ref?: Array<number | null>,
  rho?: Array<number | null>,
): Array<number | null> {
  const unwrapped = unwrapPhase(phi);
  // QC mask (applied before fitting so masked gates break the window):
  // KDP is only meaningful in real echo — require REF ≥ 0 dBZ (the same
  // floor the reflectivity painter uses) and RHO ≥ 0.8 (non-meteorological
  // scatter floor). Weak-echo PHI noise otherwise fits fake ramps.
  for (let g = 0; g < unwrapped.length; g++) {
    if (unwrapped[g] === null) continue;
    if (ref != null && (ref[g] == null || (ref[g] as number) < 0)) {
      unwrapped[g] = null;
      continue;
    }
    if (rho != null && (rho[g] == null || (rho[g] as number) < KDP_RHO_MIN)) unwrapped[g] = null;
  }
  // Contiguity: drop isolated islands shorter than 5 valid gates — a
  // least-squares window centered on speckle is noise, not a phase ramp.
  {
    let runStart = -1;
    for (let g = 0; g <= unwrapped.length; g++) {
      const valid = g < unwrapped.length && unwrapped[g] !== null;
      if (valid && runStart < 0) runStart = g;
      if (!valid && runStart >= 0) {
        if (g - runStart < 5) for (let k = runStart; k < g; k++) unwrapped[k] = null;
        runStart = -1;
      }
    }
  }
  // Smooth the unwrapped phase with a short running mean before
  // differentiating — differentiating amplifies gate-to-gate jitter, so the
  // operational algorithm smooths ΦDP first (9 gates here).
  const n = unwrapped.length;
  const smoothHalf = Math.floor(KDP_SMOOTH_GATES / 2);
  const smoothed: Array<number | null> = new Array(n).fill(null);
  for (let g = 0; g < n; g++) {
    if (unwrapped[g] === null) continue;
    let s = 0;
    let cnt = 0;
    for (let k = Math.max(0, g - smoothHalf); k <= Math.min(n - 1, g + smoothHalf); k++) {
      const v = unwrapped[k];
      if (v !== null) {
        s += v;
        cnt++;
      }
    }
    if (cnt > 0) smoothed[g] = s / cnt;
  }
  const out: Array<number | null> = new Array(n).fill(null);
  const gateKm = gateSpacingM / 1000;
  for (let g = 0; g < n; g++) {
    const strong = ref != null && ref[g] != null && (ref[g] as number) >= KDP_STRONG_DBZ;
    const win = strong ? KDP_WINDOW_STRONG : KDP_WINDOW_WEAK;
    const half = Math.floor(win / 2);
    const y: number[] = [];
    for (let k = Math.max(0, g - half); k <= Math.min(n - 1, g + half); k++) {
      const v = smoothed[k];
      if (v !== null) y.push(v);
    }
    // Need a meaningful fit: ≥ half the window's gates carrying PHI.
    const span = Math.min(n - 1, g + half) - Math.max(0, g - half) + 1;
    if (y.length < Math.max(3, Math.ceil(span / 2))) continue;
    const slopeDegPerGate = lsSlope(y);
    if (!Number.isFinite(slopeDegPerGate)) continue;
    const kdp = slopeDegPerGate / gateKm / 2; // ΦDP is two-way phase
    out[g] = Math.max(-KDP_CLAMP, Math.min(KDP_CLAMP, kdp));
  }
  return out;
}

export interface DerivedMomentData {
  /** Quantized 16-bit rows, one per radial (raw 0 = nodata). */
  data: Uint16Array[];
  scale: number;
  offset: number;
  wordSize: 16;
  numGates: number;
}

/** Quantize float values into 16-bit raw words invertible by momentValue:
 * raw = round(v * scale + offset), nodata → 0. Values are pre-clamped so
 * raw stays in [2, 65535]. */
export function quantizeRows(
  rows: Array<Array<number | null>>,
  scale: number,
  offset: number,
): Uint16Array[] {
  return rows.map((row) => {
    const out = new Uint16Array(row.length);
    for (let i = 0; i < row.length; i++) {
      const v = row[i];
      if (v === null || !Number.isFinite(v)) continue;
      const raw = Math.round(v * scale + offset);
      out[i] = Math.max(2, Math.min(65535, raw));
    }
    return out;
  });
}

/** KDP quantization: v ∈ [-20, +20] °/km → raw ∈ [2000, 62000]. */
export const KDP_QUANT_SCALE = 1400;
export const KDP_QUANT_OFFSET = 30000;

/** Derive a full KDP moment for a cut (needs PHI; REF optional but used for
 * the adaptive window when present). Null when the cut carries no PHI. */
export function deriveKdpMoment(cut: L2Cut): DerivedMomentData | null {
  const phi = cut.moments.PHI;
  if (!phi) return null;
  const ref = cut.moments.REF ?? null;
  const rho = cut.moments.RHO ?? null; // optional QC mask when decoded
  const decode = (m: typeof phi, r: number): Array<number | null> => {
    const row: Array<number | null> = new Array(m.numGates);
    for (let g = 0; g < m.numGates; g++) row[g] = momentValue(m.data[r][g], m.scale, m.offset);
    return row;
  };
  /** Resample another moment onto PHI's gate grid by RANGE (moments carry
   * different gate counts — e.g. REF reaches 460 km where PHI stops at
   * 300 km, so index alignment silently fails). Nearest gate by range. */
  const resample = (m: NonNullable<typeof ref>, r: number): Array<number | null> => {
    const out: Array<number | null> = new Array(phi.numGates).fill(null);
    if (m.data.length !== phi.data.length) return out;
    for (let g = 0; g < phi.numGates; g++) {
      const rangeM = phi.firstGate + g * phi.gateSpacing;
      const mg = Math.floor((rangeM - m.firstGate) / m.gateSpacing + 0.5);
      if (mg >= 0 && mg < m.numGates) out[g] = momentValue(m.data[r][mg], m.scale, m.offset);
    }
    return out;
  };
  const rows: Array<Array<number | null>> = [];
  for (let r = 0; r < phi.data.length; r++) {
    const phiRow = decode(phi, r);
    const refRow = ref ? resample(ref, r) : undefined;
    const rhoRow = rho ? resample(rho, r) : undefined;
    rows.push(deriveKdpRadial(phiRow, phi.gateSpacing, refRow, rhoRow));
  }
  return {
    data: quantizeRows(rows, KDP_QUANT_SCALE, KDP_QUANT_OFFSET),
    scale: KDP_QUANT_SCALE,
    offset: KDP_QUANT_OFFSET,
    wordSize: 16,
    numGates: phi.numGates,
  };
}
