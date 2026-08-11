// KDP derivation tests: least-squares slope mechanics, phase unwrapping,
// the adaptive 9/25-gate window, quantization round-trip — plus a
// fixture-backed sanity pass over the real KOHX PHI moment (CI-safe skip).

import * as fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { decodeVolume, momentValue } from "./decoder";
import {
  KDP_QUANT_OFFSET,
  KDP_QUANT_SCALE,
  deriveKdpMoment,
  deriveKdpRadial,
  lsSlope,
  quantizeRows,
  unwrapPhase,
} from "./kdp";

const FIXTURE = "/tmp/l2/Level2_KOHX_20260804_1659.ar2v";
function loadFixture(): Uint8Array | null {
  try {
    return new Uint8Array(fs.readFileSync(FIXTURE));
  } catch {
    return null;
  }
}

describe("lsSlope", () => {
  it("recovers exact slopes of perfect lines", () => {
    expect(lsSlope([3, 5, 7, 9, 11])).toBeCloseTo(2, 10);
    expect(lsSlope([10, 8, 6, 4])).toBeCloseTo(-2, 10);
    expect(lsSlope([4, 4, 4, 4])).toBeCloseTo(0, 10);
    expect(Number.isNaN(lsSlope([1]))).toBe(true);
  });
});

describe("unwrapPhase", () => {
  it("removes 360° wraps and leaves nodata holes untouched", () => {
    const phi: Array<number | null> = [170, 175, -179, -174, null, -170];
    const out = unwrapPhase(phi);
    expect(out[0]).toBeCloseTo(170, 6);
    expect(out[1]).toBeCloseTo(175, 6);
    expect(out[2]).toBeCloseTo(181, 6); // -179 + 360
    expect(out[3]).toBeCloseTo(186, 6);
    expect(out[4]).toBeNull();
    expect(out[5]).toBeCloseTo(190, 6); // offset survives the hole
  });

  it("handles wrap-down jumps too", () => {
    const out = unwrapPhase([-170, -175, 179, 175]);
    expect(out[2]).toBeCloseTo(-181, 6);
    expect(out[3]).toBeCloseTo(-185, 6);
  });
});

describe("deriveKdpRadial", () => {
  it("recovers a known KDP from a linear PHI ramp (KDP = slope/2)", () => {
    // True KDP 3 °/km → ΦDP slope 6 °/km; gates at 250 m → 1.5 °/gate.
    const phi = Array.from({ length: 60 }, (_, g) => 20 + g * 1.5);
    const kdp = deriveKdpRadial(phi, 250);
    // Interior gates (away from window-edge truncation) must hit 3 °/km.
    for (let g = 15; g < 45; g++) {
      expect(kdp[g]).toBeCloseTo(3, 1);
    }
  });

  it("uses the 9-gate window where REF ≥ 40 dBZ (less smoothing)", () => {
    // Noisy PHI around a 2 °/km slope; weak-echo gates smooth over 25,
    // strong-echo gates track the local slope over 9.
    const phi: Array<number | null> = [];
    let v = 0;
    for (let g = 0; g < 60; g++) {
      v += g >= 30 ? 4.0 : 0.0; // slope steps up at gate 30: 0 → 2 °/km KDP
      phi.push(v + (g % 2 === 0 ? 1.5 : -1.5)); // ±1.5° sawtooth noise
    }
    const ref = Array.from({ length: 60 }, (_, g) => (g >= 20 && g < 40 ? 45 : 15));
    const kdp = deriveKdpRadial(phi, 250, ref);
    // Deep inside the weak region the sawtooth averages out over 25 gates.
    expect(Math.abs(kdp[10] as number)).toBeLessThan(0.5);
    // In the strong region (9-gate window) the fit follows the local slope:
    // 4 °/gate at 250 m → 16 °/km ΦDP slope → KDP = 8 °/km.
    expect(kdp[35]).toBeCloseTo(8, 0);
  });

  it("returns null where too few gates carry PHI", () => {
    const phi: Array<number | null> = Array.from({ length: 40 }, () => null);
    phi[10] = 50;
    phi[11] = 51;
    const kdp = deriveKdpRadial(phi, 250);
    expect(kdp.every((v) => v === null)).toBe(true);
  });
});

describe("quantization round-trip", () => {
  it("raw words decode back through momentValue within quant error", () => {
    const rows: Array<Array<number | null>> = [[-2.5, null, 0, 3.75, 19.9]];
    const [q] = quantizeRows(rows, KDP_QUANT_SCALE, KDP_QUANT_OFFSET);
    expect(q[0]).toBeGreaterThanOrEqual(2);
    expect(q[1]).toBe(0); // nodata
    const back = momentValue(q[3], KDP_QUANT_SCALE, KDP_QUANT_OFFSET)!;
    expect(back).toBeCloseTo(3.75, 2);
  });
});

describe.skipIf(loadFixture() === null)("deriveKdpMoment (KOHX fixture)", () => {
  // Lazy decode — see decoder.test.ts; skipIf callbacks still run at collection.
  let vol!: ReturnType<typeof decodeVolume>;
  beforeAll(() => {
    vol = decodeVolume(loadFixture()!, { moments: ["PHI", "REF", "RHO"] });
  });

  it("derives a full-cut KDP moment with plausible physical stats", () => {
    const cut = vol.cuts.find((c) => c.cut === 1)!; // 0.53° surveillance cut
    const d = deriveKdpMoment(cut)!;
    expect(d).not.toBeNull();
    expect(d.data.length).toBe(cut.radialCount);
    expect(d.numGates).toBe(cut.moments.PHI!.numGates);
    let valid = 0;
    let inBand = 0;
    let sum = 0;
    for (const row of d.data) {
      for (const raw of row) {
        if (raw < 2) continue;
        const v = momentValue(raw, d.scale, d.offset)!;
        valid++;
        sum += Math.abs(v);
        if (v >= -2 && v <= 8) inBand++;
      }
    }
    // Real storm volume: KDP survives only in QC-passing meteorological
    // echo (the operational product behaves the same), almost all derived
    // values sit in the -2…+8 °/km band, and the mean |KDP| is modest.
    expect(valid).toBeGreaterThan(3_000);
    expect(inBand / valid).toBeGreaterThan(0.9);
    expect(sum / valid).toBeLessThan(3);
  });

  it("agrees with the conceptual finite difference on clean stretches", () => {
    const cut = vol.cuts.find((c) => c.cut === 1)!;
    const phi = cut.moments.PHI!;
    const ref = cut.moments.REF!;
    const d = deriveKdpMoment(cut)!;
    // Scan radials × gate windows for clean, QC-passing stretches and check
    // derived KDP against (Φ(r2) − Φ(r1)) / (2·Δr).
    let checked = 0;
    for (let r = 0; r < phi.data.length && checked < 5; r++) {
      for (const g0 of [100, 200, 300, 400, 500]) {
        if (checked >= 5) break;
        const g1 = g0 + 19;
        if (g1 >= phi.numGates) continue;
        const vals: number[] = [];
        let ok = true;
        for (let g = g0; g <= g1; g++) {
          const v = momentValue(phi.data[r][g], phi.scale, phi.offset);
          const z = momentValue(ref.data[r][g], ref.scale, ref.offset);
          if (v === null || z === null) {
            ok = false;
            break;
          }
          vals.push(v);
        }
        if (!ok) continue;
        const mid = momentValue(d.data[r][g0 + 9], d.scale, d.offset);
        if (mid === null) continue; // QC-masked window — not a clean stretch
        const spanKm = 19 * (phi.gateSpacing / 1000);
        let dPhi = vals[19] - vals[0];
        while (dPhi > 180) dPhi -= 360;
        while (dPhi < -180) dPhi += 360;
        const conceptual = dPhi / (2 * spanKm);
        expect(Math.abs(mid - conceptual)).toBeLessThan(1.0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("returns null for a cut without PHI (Doppler split cut)", () => {
    const cut2 = vol.cuts.find((c) => c.cut === 2);
    // The filtered decode above only kept PHI+REF — cut 2 has neither.
    expect(cut2 ? deriveKdpMoment(cut2) : null).toBeNull();
  });
});
