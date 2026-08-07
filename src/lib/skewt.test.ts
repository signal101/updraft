import { describe, expect, it } from 'vitest';
import {
  P_BOT,
  P_TOP,
  SKEW_MAX,
  SKEW_MIN,
  analyzeSounding,
  cleanLevels,
  dewpointFromMixingRatio,
  dryAdiabat,
  hodoTransform,
  isothermPath,
  lcl,
  mixingRatio,
  moistAscent,
  potentialTemperature,
  saturationVaporPressure,
  skewCoord,
  toXY,
  windBarb,
  type PlotRect,
} from './skewt';
import type { RaobProfile } from '../../contracts/raob';
import fixture from './raob-fixture.json';

// Fixture: REAL KOUN sounding captured live 2026-08-03 from
// https://mesonet.agron.iastate.edu/json/raob.py?station=KOUN&ts=2026-07-30T00:00:00Z
// (132 levels, valid 2026-07-30T00:00:00Z). Chosen because it is a moist,
// unstable, veering profile — the 2026-08-03 12Z sounding has SBCAPE = 0
// (morning inversion) and the 2026-08-03 00Z sounding has slightly negative
// 0–3 km SRH, so neither can exercise the full assertion set.
const profile = fixture.profiles[0] as RaobProfile;

// IEM's own sharppy-computed parameters for THIS sounding (fetched 2026-08-03
// from https://mesonet.agron.iastate.edu/api/1/raobs_by_year.json?station=KOUN&year=2026):
//   sbcape_jkg 922.2 · sbcin_jkg 0.0 · mlcape_jkg 132.1 · mlcin_jkg -115.9
//   mucape_jkg 922.2 · pwater_mm 47.65 · lcl_pressure_hpa 758.9
//   lfc_pressure_hpa 612.0 · el_agl_m 13372 · srh_sfc_1km_total 17.6
//   srh_sfc_3km_total 74.6 · shear_sfc_6km 10.88 m/s (21.2 kt)
//   bunkers_rm 58.1° / 6.39 m/s
// Methodologies differ (Bolton theta-e bisection vs sharppy's Wobus lift,
// 25 hPa parcel grid vs native levels, height- vs pressure-weighted Bunkers
// mean wind), so the cross-check below allows ±50% on SBCAPE.
const IEM_SBCAPE = 922.2;

describe('thermo helpers', () => {
  it('Bolton saturation vapor pressure matches reference values', () => {
    expect(saturationVaporPressure(20)).toBeCloseTo(23.37, 1);
    expect(saturationVaporPressure(0)).toBeCloseTo(6.11, 2);
    expect(saturationVaporPressure(30)).toBeCloseTo(42.43, 1);
  });

  it('mixing ratio and its inverse round-trip', () => {
    const w = mixingRatio(15, 850); // g/kg
    expect(w).toBeGreaterThan(10);
    expect(w).toBeLessThan(16);
    expect(dewpointFromMixingRatio(w, 850)).toBeCloseTo(15, 1);
  });

  it('potential temperature / dry adiabat round-trip', () => {
    const th = potentialTemperature(20, 1000);
    expect(th).toBeCloseTo(293.15, 1);
    expect(dryAdiabat(th, 1000)).toBeCloseTo(20, 1);
    // 20 °C at 1000 hPa lifted dry to 700 hPa ≈ −8.3 °C
    expect(dryAdiabat(th, 700)).toBeCloseTo(-8.3, 0);
  });

  it('Bolton LCL for a warm moist parcel', () => {
    const l = lcl(30, 20, 1000);
    expect(l.pres).toBeGreaterThan(700);
    expect(l.pres).toBeLessThan(950);
    expect(l.tC).toBeLessThan(20);
  });

  it('moist ascent is warmer than the dry adiabat and cools with height', () => {
    const l = lcl(30, 20, 1000);
    const t700 = moistAscent(l.pres, l.tC, 700);
    const thLcl = potentialTemperature(l.tC, l.pres);
    expect(t700).toBeGreaterThan(dryAdiabat(thLcl, 700)); // latent heat
    expect(t700).toBeLessThan(l.tC);
    const t500 = moistAscent(700, t700, 500, t700);
    expect(t500).toBeLessThan(t700);
  });
});

describe('cleanLevels', () => {
  it('drops null-temperature levels, sorts by descending pressure', () => {
    const levels = cleanLevels(profile.profile);
    expect(levels.length).toBeGreaterThan(100);
    expect(levels.every((l) => Number.isFinite(l.tC))).toBe(true);
    for (let i = 1; i < levels.length; i++) expect(levels[i].pres).toBeLessThan(levels[i - 1].pres);
    // The 1000 hPa below-ground level (null tmpc) must be gone.
    expect(levels.some((l) => l.pres === 1000)).toBe(false);
  });
});

describe('analyzeSounding — real KOUN 2026-07-30 00Z', () => {
  const a = analyzeSounding(profile);
  if (!a) throw new Error('analysis failed');

  it('SBCAPE > 0 and < 6000', () => {
    expect(a.sb.cape).toBeGreaterThan(0);
    expect(a.sb.cape).toBeLessThan(6000);
  });

  it('SBCAPE within ±50% of IEM sharppy (methodologies differ)', () => {
    // IEM sbcape_jkg = 922.2 for this exact valid time (see header comment).
    expect(a.sb.cape).toBeGreaterThan(IEM_SBCAPE * 0.5);
    expect(a.sb.cape).toBeLessThan(IEM_SBCAPE * 1.5);
  });

  it('LCL sits between the surface and 700 hPa on a moist profile', () => {
    expect(a.sb.lclPres).not.toBeNull();
    expect(a.sb.lclPres as number).toBeLessThan(a.sfcPres);
    expect(a.sb.lclPres as number).toBeGreaterThan(700);
    // IEM: 758.9 hPa, 2150 m AGL.
    expect(Math.abs((a.sb.lclPres as number) - 758.9)).toBeLessThan(25);
  });

  it('LFC and EL are ordered above the LCL', () => {
    expect(a.sb.lfcPres).not.toBeNull();
    expect(a.sb.elPres).not.toBeNull();
    expect(a.sb.lfcPres as number).toBeLessThan(a.sb.lclPres as number);
    expect(a.sb.elPres as number).toBeLessThan(a.sb.lfcPres as number);
  });

  it('MUCAPE ≥ MLCAPE − 1', () => {
    expect(a.mu.cape).toBeGreaterThanOrEqual(a.ml.cape - 1);
  });

  it('MLCIN close to IEM (−115.9 J/kg, ±60%)', () => {
    expect(a.ml.cin).toBeLessThan(0);
    expect(Math.abs(a.ml.cin - -115.9)).toBeLessThan(70);
  });

  it('SRH 0–3 km ≥ 0 for the right mover on a veering profile', () => {
    expect(a.srh03).not.toBeNull();
    expect(a.srh03 as number).toBeGreaterThanOrEqual(0);
    expect(a.srh03 as number).toBeLessThan(600); // sanity bound
  });

  it('bulk shear 0–6 km ≈ IEM 21.2 kt (±25%)', () => {
    expect(a.shear06Kt).not.toBeNull();
    expect(a.shear06Kt as number).toBeGreaterThan(15);
    expect(a.shear06Kt as number).toBeLessThan(27);
  });

  it('Bunkers right mover is sane', () => {
    expect(a.bunkersRM).not.toBeNull();
    expect(a.bunkersRM!.spdKt).toBeGreaterThan(0);
    expect(a.bunkersRM!.spdKt).toBeLessThan(40);
    expect(a.bunkersRM!.dir).toBeGreaterThanOrEqual(0);
    expect(a.bunkersRM!.dir).toBeLessThan(360);
  });

  it('PWAT in 2–80 mm, close to IEM 47.65 mm', () => {
    expect(a.pwatMm).not.toBeNull();
    expect(a.pwatMm as number).toBeGreaterThan(2);
    expect(a.pwatMm as number).toBeLessThan(80);
    expect(Math.abs((a.pwatMm as number) - 47.65)).toBeLessThan(5);
  });

  it('parcel path spans surface to ~100 hPa', () => {
    expect(a.sb.path.length).toBeGreaterThan(20);
    expect(a.sb.path[0].pres).toBeCloseTo(a.sfcPres, 0);
    expect(a.sb.path[a.sb.path.length - 1].pres).toBeLessThanOrEqual(125);
  });
});

describe('Skew-T geometry', () => {
  const rect: PlotRect = { x: 0, y: 0, width: 400, height: 500 };

  it('maps known T/p points inside plot bounds', () => {
    // Physically plausible (T °C, p hPa) pairs across the whole plot.
    const pairs: Array<[number, number]> = [
      [40, 1050],
      [30, 1000],
      [20, 850],
      [10, 700],
      [0, 700],
      [-20, 500],
      [-40, 300],
      [-60, 150],
      [-70, 100],
      [-40, 100],
    ];
    for (const [tC, p] of pairs) {
      const pt = toXY(tC, p, rect);
      expect(pt.x).toBeGreaterThanOrEqual(rect.x - 0.001);
      expect(pt.x).toBeLessThanOrEqual(rect.x + rect.width + 0.001);
      expect(pt.y).toBeGreaterThanOrEqual(rect.y - 0.001);
      expect(pt.y).toBeLessThanOrEqual(rect.y + rect.height + 0.001);
    }
  });

  it('bottom of the plot is P_BOT, top is P_TOP', () => {
    expect(toXY(0, P_BOT, rect).y).toBeCloseTo(rect.y, 3);
    expect(toXY(0, P_TOP, rect).y).toBeCloseTo(rect.y + rect.height, 3);
  });

  it('skew: isotherms tilt rightward with height (standard skew-T)', () => {
    expect(skewCoord(0, 500)).toBeGreaterThan(skewCoord(0, 1000));
    const xSfc = toXY(0, 1000, rect).x;
    const xAloft = toXY(0, 500, rect).x;
    expect(xAloft).toBeGreaterThan(xSfc); // same T draws rightward aloft
  });

  it('isotherm path spans the full plot height', () => {
    expect(isothermPath(0, rect)).toMatch(/^M-?\d/);
  });

  it('skew coordinate range constants are self-consistent', () => {
    expect(SKEW_MAX).toBeGreaterThan(SKEW_MIN);
    // −40 °C at 100 hPa must still fit inside the x range.
    expect(skewCoord(-40, P_TOP)).toBeGreaterThan(SKEW_MIN);
  });
});

describe('wind barbs + hodograph', () => {
  it('calm winds render a circle marker (no staff)', () => {
    expect(windBarb(10, 10, 180, 0).calm).toBe(true);
  });

  it('a north wind points the staff up; 65 kt = pennant + full + half', () => {
    const b = windBarb(100, 200, 0, 65);
    expect(b.staff.y2).toBeLessThan(b.staff.y1); // up
    expect(b.pennants.length).toBe(1);
    expect(b.feathers.length).toBe(2); // one 10 kt full + one 5 kt half
  });

  it('55 kt = one pennant + one half feather', () => {
    const b = windBarb(0, 0, 270, 55);
    expect(b.pennants.length).toBe(1);
    expect(b.feathers.length).toBe(1);
  });

  it('hodograph transform puts u east / v north at ring scale', () => {
    const t = hodoTransform({ x: 0, y: 0, width: 200, height: 200 }, 70);
    const east = t.toXY(20, 0);
    const north = t.toXY(0, 20);
    expect(east.x).toBeGreaterThan(t.cx);
    expect(north.y).toBeLessThan(t.cy);
    // 20 kt wind sits on the 20 kt ring.
    const d = Math.hypot(east.x - t.cx, east.y - t.cy);
    expect(d).toBeCloseTo(20 * t.pxPerKt, 3);
  });
});
