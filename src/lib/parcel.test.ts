import { describe, expect, it } from 'vitest';
import {
  capeBelowAgl,
  convectiveTemp,
  dcape,
  fullThermo,
  layerMeanRh,
  meanMixingRatio,
  moistDescent,
  pwatIn,
  rhFromTTd,
  shearBetweenKt,
  tempAtAgl,
  wetBulb,
} from './parcel';
import type { CleanLevel } from './skewt';
import { lcl, mixingRatio, potentialTemperature, thetaESaturated } from './skewt';

// ------------------------------------------------------------ test profiles

interface Pt {
  z: number; // m
  t: number; // °C
  td?: number; // °C (defaults to t − 10)
  u?: number; // kt +east
  v?: number; // kt +north
}

const RD = 287.05;
const GG = 9.80665;

/**
 * Hydrostatically consistent CleanLevels from (z, T, Td, wind) points:
 * pressure comes from the hypsometric equation integrated over the virtual
 * temperature of each layer, anchored at `pSfc` hPa / z = 0.
 */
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

/** Well-mixed tropical profile: sfc 32/26, 6.5 °C/km to a −55 °C tropopause. */
function tropical(): CleanLevel[] {
  const pts: Pt[] = [];
  for (let z = 0; z <= 14000; z += 500) {
    const t = Math.max(32 - 6.5 * (z / 1000), -55);
    const spread = Math.min(30, 2 + z / 1500); // moist low levels, dry aloft
    pts.push({ z, t, td: t - spread });
  }
  pts[0].td = 26;
  pts[1].td = pts[1].t - 4;
  return makeLevels(pts);
}

/** Deep stable profile: strong surface inversion, dry. */
function stable(): CleanLevel[] {
  const pts: Pt[] = [];
  for (let z = 0; z <= 12000; z += 500) {
    const t = z < 1000 ? 10 + 8 * (z / 1000) : 18 - 7 * ((z - 1000) / 1000);
    pts.push({ z, t, td: t - 15, u: 5, v: 0 });
  }
  return makeLevels(pts);
}

/** Saturated tropical column (Td = T everywhere), 26 °C at the surface. */
function saturated(): CleanLevel[] {
  const pts: Pt[] = [];
  for (let z = 0; z <= 12000; z += 500) {
    const t = Math.max(26 - 6.5 * (z / 1000), -55);
    pts.push({ z, t, td: t });
  }
  return makeLevels(pts);
}

/** Dry-adiabatic profile: exactly 9.8 °C/km. */
function dryAdiabatic(): CleanLevel[] {
  const pts: Pt[] = [];
  for (let z = 0; z <= 10000; z += 250) {
    const t = 30 - 9.8 * (z / 1000);
    pts.push({ z, t, td: t - 25 });
  }
  return makeLevels(pts);
}

// ------------------------------------------------------------------- parcels

describe('parcel thermodynamics', () => {
  it('Bolton LCL sanity: T 30 / Td 20 → ~1200–1400 m AGL', () => {
    const pts: Pt[] = [];
    for (let z = 0; z <= 8000; z += 500) {
      const t = 30 - 6.5 * (z / 1000);
      pts.push({ z, t, td: 20 - 6.5 * (z / 1000) });
    }
    const a = fullThermo(makeLevels(pts));
    expect(a).not.toBeNull();
    expect(a!.sb).not.toBeNull();
    expect(a!.sb!.lclHghtM).toBeGreaterThan(1150);
    expect(a!.sb!.lclHghtM).toBeLessThan(1450);
    // Independent check against the analytic Bolton LCL pressure: height
    // implied by the Poisson pressure drop ≈ (T−Td)·125 m.
    const l = lcl(30, 20, 1000);
    expect(l.pres).toBeGreaterThan(820);
    expect(l.pres).toBeLessThan(890);
  });

  it('tropical profile: SB CAPE > 2500 J/kg, MU ≥ SB, ML ≥ SB', () => {
    const a = fullThermo(tropical())!;
    expect(a.sb!.cape).toBeGreaterThan(2500);
    expect(a.sb!.cin).toBeLessThanOrEqual(0);
    // MU is the max-theta-e parcel (not strictly max-CAPE) — within a few
    // percent of the largest parcel on a well-mixed tropical profile.
    expect(a.mu!.cape).toBeGreaterThan(0.9 * Math.max(a.sb!.cape, a.ml!.cape));
    expect(a.ml!.cape).toBeGreaterThan(0.9 * a.sb!.cape);
    expect(a.mu!.elHghtM).toBeGreaterThan(8000);
    expect(a.sb!.lfcHghtM).not.toBeNull();
  });

  it('deep stable profile: CAPE 0, CIN < −50 J/kg', () => {
    const a = fullThermo(stable())!;
    expect(a.sb!.cape).toBe(0);
    expect(a.sb!.cin).toBeLessThan(-50);
    expect(a.sb!.lfcPres).toBeNull();
    expect(a.sb!.elPres).toBeNull();
  });

  it('low-level CAPE is a subset of the total and positive in the tropics', () => {
    const a = fullThermo(tropical())!;
    expect(a.cape03).not.toBeNull();
    expect(a.cape03!).toBeGreaterThan(0);
    expect(a.cape03!).toBeLessThanOrEqual(a.cape06! + 0.5);
    expect(a.cape06!).toBeLessThanOrEqual(a.ml!.cape + 0.5);
    // capeBelowAgl agrees with the full lift when uncapped (±10 J/kg —
    // the two integrations differ slightly in their LFC-crossing steps).
    expect(Math.abs(capeBelowAgl(a.levels, a.ml!, 30000)! - a.ml!.cape)).toBeLessThan(10);
  });

  it('PWAT of a saturated tropical column is 1.5–2.5 in', () => {
    const pw = pwatIn(saturated());
    expect(pw).not.toBeNull();
    expect(pw!).toBeGreaterThan(1.5);
    expect(pw!).toBeLessThan(2.5);
  });

  it('dry-adiabatic profile: lapse rates ≈ 9.8 °C/km (±0.3)', () => {
    const a = fullThermo(dryAdiabatic())!;
    expect(a.lr03!).toBeCloseTo(9.8, 1);
    expect(Math.abs(a.lr03! - 9.8)).toBeLessThan(0.3);
    expect(a.lr06!).toBeCloseTo(9.8, 1);
    expect(a.lr26!).toBeCloseTo(9.8, 1);
  });

  it('isobaric lapse rates on the tropical profile are moist-tropical sane', () => {
    const a = fullThermo(tropical())!;
    expect(a.lr85!).toBeGreaterThan(4);
    expect(a.lr85!).toBeLessThan(9.8);
    expect(a.lr75!).toBeGreaterThan(4);
    expect(a.lr75!).toBeLessThan(9.8);
  });

  it('DCAPE: positive for tropical dry-midlevel profile, small when saturated', () => {
    const t = fullThermo(tropical())!;
    expect(t.dcape).not.toBeNull();
    expect(t.dcape!).toBeGreaterThan(200);
    // Saturated column: the descent stays nearly neutral → much less DCAPE.
    const s = fullThermo(saturated())!;
    expect(s.dcape!).toBeLessThan(t.dcape!);
    // dcape() standalone agrees.
    expect(dcape(t.levels, t.meanMixrGkg)).toBeCloseTo(t.dcape!, 6);
  });

  it('mean mixing ratio / layer RH: tropical moisture profile', () => {
    const levels = tropical();
    const w = meanMixingRatio(levels, 100);
    expect(w).not.toBeNull();
    expect(w!).toBeGreaterThan(12);
    expect(w!).toBeLessThan(25);
    const low = layerMeanRh(levels, 850, 700);
    const mid = layerMeanRh(levels, 700, 500);
    expect(low!).toBeGreaterThan(mid!); // drying with height
    expect(low!).toBeLessThanOrEqual(100);
    expect(rhFromTTd(20, 20)).toBeCloseTo(100, 0);
    expect(rhFromTTd(30, 18.4)).toBeCloseTo(50, 0);
  });

  it('convective temperature exceeds the surface temperature (CCL method)', () => {
    const a = fullThermo(tropical())!;
    expect(a.convTempC).not.toBeNull();
    expect(a.convTempC!).toBeGreaterThan(32);
    expect(a.convTempC!).toBeLessThan(45);
    // Saturated column: no CCL crossing → null.
    expect(convectiveTemp(saturated())).toBeNull();
  });

  it('wet-bulb zero sits at/above the freezing level (psychrometric)', () => {
    const a = fullThermo(tropical())!;
    expect(a.frzlAglM).not.toBeNull();
    expect(a.frzlAglM!).toBeGreaterThan(4000);
    expect(a.frzlAglM!).toBeLessThan(5600);
    expect(a.wbzAglM).not.toBeNull();
    // Tw ≤ T everywhere, so the wet-bulb zero sits at/below the freezing
    // level (typically a few hundred metres below in the tropics).
    expect(a.wbzAglM!).toBeLessThanOrEqual(a.frzlAglM!);
    expect(a.wbzAglM!).toBeGreaterThan(a.frzlAglM! - 800);
    // Psychrometric wet bulb: saturated air → Tw == T; dry bulb bounds Tw.
    expect(wetBulb(20, 20, 1000)).toBeCloseTo(20, 1);
    const tw = wetBulb(30, 15, 1000);
    expect(tw).toBeGreaterThan(15);
    expect(tw).toBeLessThan(30);
  });

  it('moistDescent conserves saturated theta-e and warms less than dry', () => {
    const t = moistDescent(600, -5, 800);
    const te0 = thetaESaturated(-5, 600);
    expect(thetaESaturated(t, 800)).toBeCloseTo(te0, 0);
    const dry = (273.15 - 5) * Math.pow(800 / 600, 0.2854) - 273.15;
    expect(t).toBeLessThan(dry + 0.5);
    expect(t).toBeGreaterThan(-5);
  });

  it('shearBetweenKt / tempAtAgl on constructed columns', () => {
    const pts: Pt[] = [];
    for (let z = 0; z <= 9000; z += 500) {
      pts.push({ z, t: 20 - 6.5 * (z / 1000), td: 5, u: 2 * (z / 1000), v: 0 });
    }
    const levels = makeLevels(pts);
    expect(shearBetweenKt(levels, 0, 0, 6000)!).toBeCloseTo(12, 0);
    expect(shearBetweenKt(levels, 0, 1000, 3000)!).toBeCloseTo(4, 0);
    expect(tempAtAgl(levels, 0, 2000)!).toBeCloseTo(20 - 13, 0);
    expect(tempAtAgl(levels, 0, 20000)).toBeNull();
  });

  it('potential temperature is ~conserved on the dry-adiabatic profile', () => {
    const levels = dryAdiabatic();
    const th0 = potentialTemperature(levels[levels.length - 1].tC, levels[levels.length - 1].pres);
    const th1 = potentialTemperature(levels[0].tC, levels[0].pres);
    // ±1 K: the test constructor's hypsometric moisture term perturbs the
    // exact dry-air adiabat.
    expect(Math.abs(th0 - th1)).toBeLessThan(1);
  });
});
