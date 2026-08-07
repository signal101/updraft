import { describe, expect, it } from 'vitest';
import { composites, effectiveInflowLayer, srhLayer, stormMotions } from './composites';
import { fullThermo } from './parcel';
import type { ThermoAnalysis } from './parcel';
import type { CleanLevel } from './skewt';
import { KT, bulkShear, mixingRatio, windColumn } from './skewt';

// ------------------------------------------------------------ test profiles
// Same hydrostatic constructor as parcel.test.ts.

interface Pt {
  z: number;
  t: number;
  td?: number;
  u?: number;
  v?: number;
}

const RD = 287.05;
const GG = 9.80665;

function makeLevels(pts: Pt[], pSfc = 1000): CleanLevel[] {
  const sorted = [...pts].sort((a, b) => a.z - b.z);
  const out: CleanLevel[] = [];
  let p = pSfc;
  let prev = sorted[0];
  for (let i = 0; i < sorted.length; i++) {
    const pt = sorted[i];
    if (i > 0) {
      const tdA = prev.td ?? prev.t - 10;
      const tdB = pt.td ?? pt.t - 10;
      const tvA = (prev.t + 273.15) * (1 + 0.61 * (mixingRatio(tdA, p) / 1000));
      const tvB = (pt.t + 273.15) * (1 + 0.61 * (mixingRatio(tdB, p) / 1000));
      p *= Math.exp((-GG * (pt.z - prev.z)) / (RD * ((tvA + tvB) / 2)));
    }
    out.push({ pres: p, hght: pt.z, tC: pt.t, tdC: pt.td ?? pt.t - 10, uKt: pt.u ?? null, vKt: pt.v ?? null });
    prev = pt;
  }
  return out.sort((a, b) => b.pres - a.pres);
}

/**
 * Severe-weather profile: warm/moist surface (30/23), 6.8 °C/km lapse, and
 * a strongly veering wind profile (S → SW → W with speed increasing) —
 * classic supercell hodograph with positive 0–1 km SRH and an effective
 * inflow layer rooted at the ground.
 */
function severe(): ThermoAnalysis {
  const wind = (z: number): { u: number; v: number } => {
    // Veering: sfc from SSE, SW at 1–2 km, W/WNW aloft; speeds 12→40 kt.
    if (z < 500) return { u: 4, v: -11 };
    if (z < 1000) return { u: -8, v: -12 };
    if (z < 2000) return { u: -16, v: -12 };
    if (z < 3000) return { u: -22, v: -9 };
    if (z < 4000) return { u: -27, v: -6 };
    if (z < 6000) return { u: -32, v: -3 };
    if (z < 9000) return { u: -36, v: 0 };
    return { u: -40, v: 2 };
  };
  const pts: Pt[] = [];
  for (let z = 0; z <= 14000; z += 250) {
    const t = Math.max(30 - 6.8 * (z / 1000), -58);
    const spread = Math.min(28, 3 + z / 1200);
    pts.push({ z, t, td: z === 0 ? 23 : t - spread, ...wind(z) });
  }
  return fullThermo(makeLevels(pts))!;
}

/** Stable, calm-ish profile — every composite should collapse to ~0/null. */
function stable(): ThermoAnalysis {
  const pts: Pt[] = [];
  for (let z = 0; z <= 12000; z += 500) {
    const t = z < 1000 ? 10 + 8 * (z / 1000) : 18 - 7 * ((z - 1000) / 1000);
    pts.push({ z, t, td: t - 15, u: 5, v: 0 });
  }
  return fullThermo(makeLevels(pts))!;
}

/**
 * Elevated instability: cool/stable at the ground (SB parcel fails the EIL
 * constraints) under a warm, moist 900 hPa layer — the effective inflow base
 * sits ABOVE the ground.
 */
function elevated(): ThermoAnalysis {
  const pts: Pt[] = [];
  for (let z = 0; z <= 12000; z += 250) {
    let t: number;
    let td: number;
    if (z < 750) {
      // Stable, dry boundary layer: sfc parcel CAPE < 100 / CIN < −250.
      t = 12 + 4 * (z / 750);
      td = 2;
    } else if (z < 1500) {
      // Warm, moist elevated layer (~900 hPa) feeding storms.
      t = 16 - 6 * ((z - 750) / 1000);
      td = 13;
    } else {
      t = Math.max(16 - 4.5 - 6.5 * ((z - 1500) / 1000), -55);
      td = t - Math.min(25, 4 + (z - 1500) / 1000);
    }
    pts.push({ z, t, td, u: -15, v: -10 });
  }
  return fullThermo(makeLevels(pts))!;
}

// ------------------------------------------------------------------ motions

describe('storm motions', () => {
  const t = severe();
  const col = windColumn(t.levels, t.sfcHghtM);

  it('LM is RM mirrored about the 0–6 km mean wind', () => {
    const m = stormMotions(col);
    expect(m.rm).not.toBeNull();
    expect(m.lm).not.toBeNull();
    expect(m.mw).not.toBeNull();
    expect(m.rm!.uKt + m.lm!.uKt).toBeCloseTo(2 * m.mw!.uKt, 6);
    expect(m.rm!.vKt + m.lm!.vKt).toBeCloseTo(2 * m.mw!.vKt, 6);
    // SM defaults to the Bunkers RM.
    expect(m.sm!.uKt).toBeCloseTo(m.rm!.uKt, 9);
    expect(m.smEstimated).toBe(false);
  });

  it('RM deviates to the RIGHT of the 0–6 km shear vector', () => {
    const m = stormMotions(col);
    const b6 = bulkShear(col, 6000);
    expect(b6).not.toBeNull();
    // Deviation magnitude ≈ 7.5 m/s ≈ 14.6 kt.
    const dev = Math.hypot(m.rm!.uKt - m.mw!.uKt, m.rm!.vKt - m.mw!.vKt);
    expect(dev).toBeCloseTo(7.5 / 0.514444, 0);
  });
});

// ------------------------------------------------------------- effective layer

describe('effective inflow layer', () => {
  it('ground-rooted EIL on the severe profile: base at 0, EBWD/ESRH present', () => {
    const t = severe();
    const eil = effectiveInflowLayer(t);
    expect(eil).not.toBeNull();
    expect(eil!.baseAglM).toBe(0);
    expect(eil!.topAglM).toBeGreaterThan(500);
    const c = composites(t);
    expect(c.eil).not.toBeNull();
    expect(c.eil!.ebwdKt).not.toBeNull();
    expect(c.eil!.ebwdKt!).toBeGreaterThan(15); // strong shear through half-EL
    expect(c.eil!.esrh).not.toBeNull();
    expect(c.eil!.esrh!).toBeGreaterThan(50); // veering inflow
  });

  it('elevated EIL: base above the ground when the SB parcel is capped', () => {
    const t = elevated();
    const eil = effectiveInflowLayer(t);
    expect(eil).not.toBeNull();
    expect(eil!.baseAglM).toBeGreaterThan(500);
  });

  it('no qualifying parcels → null EIL (stable profile)', () => {
    expect(effectiveInflowLayer(stable())).toBeNull();
  });

  it('srhLayer matches the 0-based form when the base is the ground', () => {
    const t = severe();
    const col = windColumn(t.levels, t.sfcHghtM);
    const m = stormMotions(col);
    const full = srhLayer(col, m.rm!, 0, 3000);
    expect(full).not.toBeNull();
    expect(full!).toBeGreaterThan(100);
    // A zero-depth layer scores 0.
    expect(srhLayer(col, m.rm!, 1000, 1001)).toBeCloseTo(0, 6);
  });
});

// ----------------------------------------------------------------- composites

describe('composite parameters', () => {
  it('zero-CAPE profile: STP/EHI/SCP are 0, EIL-driven params null/0', () => {
    const c = composites(stable());
    expect(c.stp).toBe(0);
    expect(c.ehi01).toBe(0);
    expect(c.ehi03).toBe(0);
    expect(c.scp).toBe(0);
    expect(c.eil).toBeNull();
    expect(c.ship).toBe(0);
    expect(c.sigSvr).toBe(0);
    expect(c.ef2Ingredients).not.toBeNull();
    expect(c.ef2Ingredients!.cape).toBe(0);
  });

  it('veering severe profile: positive SRH and STP > 0', () => {
    const c = composites(severe());
    expect(c.stp).not.toBeNull();
    expect(c.stp!).toBeGreaterThan(0);
    expect(c.scp!).toBeGreaterThan(0);
    expect(c.ehi01!).toBeGreaterThan(0);
    expect(c.ehi03!).toBeGreaterThan(c.ehi01!);
    expect(c.streamwisePct).not.toBeNull();
    expect(c.streamwisePct!).toBeGreaterThan(50); // mostly streamwise inflow
  });

  it('SHIP / BRN / SigSVR / SHERBE / VGP sane on the severe profile', () => {
    const c = composites(severe());
    expect(c.ship).not.toBeNull();
    expect(c.ship!).toBeGreaterThan(0.5);
    expect(c.ship!).toBeLessThan(20);
    expect(c.brn).not.toBeNull();
    expect(c.brn!).toBeGreaterThan(1);
    expect(c.brn!).toBeLessThan(300);
    expect(c.sigSvr!).toBeGreaterThan(0);
    expect(c.sherbe).not.toBeNull();
    expect(c.sherbe!).toBeGreaterThan(0);
    expect(c.vgp).not.toBeNull();
    expect(c.vgp!).toBeGreaterThan(0.05);
  });

  it('SHIP is 0 when the 0–6 km shear is below 7 m/s', () => {
    // Tropical thermo with weak uniform winds (5 kt through the column).
    const pts: Pt[] = [];
    for (let z = 0; z <= 14000; z += 500) {
      const t = Math.max(32 - 6.5 * (z / 1000), -55);
      pts.push({ z, t, td: z === 0 ? 26 : t - Math.min(30, 2 + z / 1500), u: 5, v: 0 });
    }
    const c = composites(fullThermo(makeLevels(pts))!);
    const col = windColumn(c.motions.sm ? fullThermo(makeLevels(pts))!.levels : [], 0);
    expect(bulkShear(col, 6000)! * KT).toBeLessThan(7);
    expect(c.ship).toBe(0);
  });

  it('EF2+ ingredients are normalized 0–1 and track the environment', () => {
    const c = composites(severe());
    const ing = c.ef2Ingredients!;
    expect(ing.cape).toBeGreaterThan(0);
    expect(ing.cape).toBeLessThanOrEqual(1);
    expect(ing.lcl).toBeGreaterThan(0);
    expect(ing.lcl).toBeLessThanOrEqual(1);
    expect(ing.esrh).toBeGreaterThan(0);
    expect(ing.esrh).toBeLessThanOrEqual(1);
    expect(ing.ebwd).toBeGreaterThan(0);
    expect(ing.ebwd).toBeLessThanOrEqual(1);
    // Stable profile: every ingredient collapses.
    const s = composites(stable()).ef2Ingredients!;
    expect(s.cape).toBe(0);
    expect(s.esrh).toBe(0);
  });
});
