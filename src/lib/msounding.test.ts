import { describe, expect, it } from 'vitest';
import {
  MSND_MODELS,
  MSND_MODEL_IDS,
  dewpointFromRhC,
  estimateSurfaceHeightM,
  freezingLevelM,
  kToC,
  modelKinematics,
  modelSoundingToRaob,
  msToKt,
  fmtFh,
  msndClampFh,
  msndSoundingUrl,
  msndValidFh,
  paToHpa,
  parseMsndLink,
  serializeMsndLink,
  uvToDirSpd,
} from './msounding';
import { KT, bulkShear, bunkersRightMover, srh } from './skewt';
import type { WindLevel } from './skewt';
import type { ModelSoundingOk } from '../../contracts/msounding';

// ---------------------------------------------------------------- conversions

describe('unit conversions', () => {
  it('kelvin → celsius', () => {
    expect(kToC(273.15)).toBeCloseTo(0, 6);
    expect(kToC(309.85712)).toBeCloseTo(36.70712, 4);
  });

  it('m/s → knots (1 kt = 0.514444 m/s)', () => {
    expect(msToKt(KT)).toBeCloseTo(1, 6);
    expect(msToKt(2.534831)).toBeCloseTo(4.9273, 3);
  });

  it('Pa → hPa', () => {
    expect(paToHpa(100000)).toBe(1000);
    expect(paToHpa(100673.49)).toBeCloseTo(1006.7349, 3);
  });

  it('dewpoint from RH (Bolton Magnus, consistent with skewt saturation VP)', () => {
    // 30 °C at 50 % RH → td ≈ 18.4 °C (standard psychrometric tables).
    expect(dewpointFromRhC(30, 50)).toBeCloseTo(18.4, 0);
    // Saturated air: td == t.
    expect(dewpointFromRhC(20, 100)).toBeCloseTo(20, 1);
  });

  it('u/v → meteorological direction + speed', () => {
    // u=-10 (flow toward the west), v=0 → wind FROM the east (090°), 10 kt.
    const w = uvToDirSpd(-10, 0);
    expect(w.drct).toBeCloseTo(90, 1);
    expect(w.sknt).toBeCloseTo(10, 6);
    // u=0, v=-10 (flow toward the south) → FROM the north (360°/0°).
    expect(uvToDirSpd(0, -10).drct).toBeCloseTo(0, 1);
  });
});

// ------------------------------------------------------------------ registry

describe('model sounding registry', () => {
  it('HRRR carries the coarse honesty flag (5 isobaric levels)', () => {
    expect(MSND_MODELS.hrrr.coarse).toBe(true);
    expect(MSND_MODELS.hrrr.levelsCount).toBe(5);
  });

  it('RAP is INCLUDED (37 levels ≥ 10) and not coarse; GFS/NAM fine grids', () => {
    expect(MSND_MODELS.rap.levelsCount).toBe(37);
    expect(MSND_MODELS.rap.coarse).toBe(false);
    expect(MSND_MODELS.gfs.levelsCount).toBe(41);
    expect(MSND_MODELS.nam.levelsCount).toBe(29);
    expect(MSND_MODEL_IDS).toEqual(['hrrr', 'rap', 'gfs', 'nam']);
  });

  it('AIGEFS is EXCLUDED — an ensemble-statistics feed, not a profile feed', () => {
    expect(MSND_MODELS.aigefs.levelsCount).toBe(0);
    expect(MSND_MODEL_IDS).not.toContain('aigefs');
  });
});

// ----------------------------------------------------------------- deep links

describe('&snd= deep link', () => {
  it('parses the mission example and round-trips', () => {
    const sel = parseMsndLink('model:hrrr@35.2,-97.45');
    expect(sel).toEqual({ model: 'hrrr', lat: 35.2, lon: -97.45 });
    const rt = parseMsndLink(serializeMsndLink({ model: 'rap', lat: 35.22, lon: -97.45 }));
    expect(rt).toEqual({ model: 'rap', lat: 35.22, lon: -97.45 });
    // Serialization snaps the point to 2 decimals.
    expect(serializeMsndLink({ model: 'hrrr', lat: 35.2, lon: -97.45 })).toBe('model:hrrr@35.20,-97.45');
  });

  it('rejects malformed / unknown-model / out-of-range links', () => {
    expect(parseMsndLink('model:ecmwf@35.2,-97.45')).toBeNull();
    expect(parseMsndLink('hrrr@35.2,-97.45')).toBeNull();
    expect(parseMsndLink('model:hrrr@95.2,-97.45')).toBeNull();
    expect(parseMsndLink('model:hrrr@35.2,-197.45')).toBeNull();
    // Valid coordinates but outside CONUS coverage (Canada / Pacific).
    expect(parseMsndLink('model:hrrr@55.2,-97.45')).toBeNull();
    expect(parseMsndLink('model:gfs@35.2,-140')).toBeNull();
    expect(parseMsndLink('')).toBeNull();
    expect(parseMsndLink(null)).toBeNull();
  });

  it('proxy URL builder targets the Hono endpoint', () => {
    const url = msndSoundingUrl({ model: 'gfs', lat: 35.2, lon: -97.45 });
    expect(url).toBe('/api/models/sounding?model=gfs&lat=35.200&lon=-97.450');
  });

  it('forecast hour rides the URL only when the model serves it', () => {
    const url = msndSoundingUrl({ model: 'hrrr', lat: 35.2, lon: -97.45 }, null, 6);
    expect(url).toBe('/api/models/sounding?model=hrrr&lat=35.200&lon=-97.450&fh=6');
    // f19 is outside HRRR coverage → omitted.
    expect(msndSoundingUrl({ model: 'hrrr', lat: 35.2, lon: -97.45 }, null, 19)).not.toContain('fh=');
    // GFS serves 3-hourly only → f1 omitted, f120 kept.
    expect(msndSoundingUrl({ model: 'gfs', lat: 35.2, lon: -97.45 }, null, 1)).not.toContain('fh=');
    expect(msndSoundingUrl({ model: 'gfs', lat: 35.2, lon: -97.45 }, null, 120)).toContain('fh=120');
  });
});

// ----------------------------------------------------------- forecast hours

describe('forecast-hour registry (GetCapabilities-verified 2026-08-04)', () => {
  it('per-model coverage matches the live TIME dimensions', () => {
    expect(MSND_MODELS.hrrr.forecastHours).toHaveLength(19); // f00–f18 PT1H
    expect(MSND_MODELS.rap.forecastHours).toHaveLength(22); // f00–f21 PT1H
    expect(MSND_MODELS.nam.forecastHours[MSND_MODELS.nam.forecastHours.length - 1]).toBe(84); // PT3H to f84
    expect(MSND_MODELS.gfs.forecastHours[MSND_MODELS.gfs.forecastHours.length - 1]).toBe(120); // capped (PT3H to f384 upstream)
    expect(MSND_MODELS.aigefs.forecastHours).toHaveLength(0); // no soundings
  });

  it('msndValidFh / msndClampFh', () => {
    expect(msndValidFh('hrrr', 18)).toBe(true);
    expect(msndValidFh('hrrr', 19)).toBe(false);
    expect(msndValidFh('rap', 21)).toBe(true);
    expect(msndValidFh('nam', 61)).toBe(false);
    expect(msndValidFh('nam', 60)).toBe(true);
    expect(msndValidFh('gfs', 120)).toBe(true);
    expect(msndClampFh('hrrr', 21)).toBe(18);
    expect(msndClampFh('nam', 61)).toBe(60);
    expect(msndClampFh('gfs', 4)).toBe(3);
    expect(fmtFh(0)).toBe('F00');
    expect(fmtFh(120)).toBe('F120');
  });
});

// ----------------------------------------------------------------- kinematics
// Synthetic wind columns with analytic expectations (kt; SRH in m²/s² via
// the SHARPpy discrete form u′₂·v′₁ − u′₁·v′₂ in m/s).

describe('hodograph kinematics', () => {
  // Note: skewt.interpWind returns null AT/ABOVE the column top, so every
  // synthetic column extends one level past the depth under test.
  it('bulk shear: calm surface + 40 kt at 6 km → 40 kt', () => {
    const col: WindLevel[] = [
      { agl: 0, uKt: 0, vKt: 0 },
      { agl: 6000, uKt: 0, vKt: 40 },
      { agl: 12000, uKt: 0, vKt: 80 },
    ];
    expect(bulkShear(col, 6000)).toBeCloseTo(40, 6);
  });

  it('SRH 0–1: two-point veering column with an explicit storm motion', () => {
    // sfc (0,0), 1 km (0,20 kt); storm motion (10,10) kt.
    // Storm-relative (m/s): p1=(−10K,−10K), p2=(−10K,+10K) →
    // contribution = u′₂·v′₁ − u′₁·v′₂ = (−10K)(−10K) − (−10K)(10K) = 200 K².
    const col: WindLevel[] = [
      { agl: 0, uKt: 0, vKt: 0 },
      { agl: 1000, uKt: 0, vKt: 20 },
      { agl: 3000, uKt: 0, vKt: 40 }, // above the tested depth (boundary rule)
    ];
    const expected = 200 * KT * KT; // 200 kt² → m²/s²
    expect(srh(col, { uKt: 10, vKt: 10 }, 1000)).toBeCloseTo(expected, 3);
  });

  it('SRH 0–3 over the same veering profile extended to 3 km', () => {
    // (0,0) → 1 km (0,20) → 3 km (0,40), motion (10,10) kt.
    // Layer 1: 200 K² (as above); layer 2: u′₂v′₁ − u′₁v′₂ with
    // p2=(−10K,10K), p3=(−10K,30K) → (−10K)(10K) − (−10K)(30K) = 200 K².
    const col: WindLevel[] = [
      { agl: 0, uKt: 0, vKt: 0 },
      { agl: 1000, uKt: 0, vKt: 20 },
      { agl: 3000, uKt: 0, vKt: 40 },
      { agl: 6000, uKt: 0, vKt: 60 }, // above the tested depth (boundary rule)
    ];
    expect(srh(col, { uKt: 10, vKt: 10 }, 3000)).toBeCloseTo(400 * KT * KT, 3);
  });

  it('Bunkers RM: 0–6 mean wind + 7.5 m/s deviant right of the shear', () => {
    // Unidirectional shear (0,0) → (0,20 kt) at 6 km: mean (0,10),
    // shear (0,20) → RM = (0,10) + 14.583 kt · (20,0)/20 = (14.583, 10).
    const col: WindLevel[] = [
      { agl: 0, uKt: 0, vKt: 0 },
      { agl: 6000, uKt: 0, vKt: 20 },
      { agl: 12000, uKt: 0, vKt: 40 }, // above the tested depth (boundary rule)
    ];
    const rm = bunkersRightMover(col);
    expect(rm).not.toBeNull();
    expect(rm!.uKt).toBeCloseTo(7.5 / KT, 2);
    expect(rm!.vKt).toBeCloseTo(10, 2);
    expect(rm!.spdKt).toBeCloseTo(Math.hypot(7.5 / KT, 10), 2);
  });
});

// ------------------------------------------------------- model-level plumbing

function syntheticSounding(levels: ModelSoundingOk['levels'], psfc: number | null): ModelSoundingOk {
  return {
    ok: true,
    model: 'test',
    run: 'TEST_20260803_0000.grib2',
    runAt: '2026-08-03T00:00:00.000Z',
    fh: 0,
    validAt: '2026-08-03T00:00:00.000Z',
    lat: 35.2,
    lon: -97.45,
    gridLat: 35.2,
    gridLon: -97.45,
    levels,
    surface: { t2m: 30, td2m: 18, u10: 0, v10: 5, mslp: 1010, psfc },
    levelsCount: levels.filter((l) => l.t != null).length,
    coarse: false,
    stale: false,
    fetchedAt: '2026-08-03T01:00:00.000Z',
  };
}

describe('modelKinematics + conversion', () => {
  it('shallow column (tops below 6 km): SRH via mean-wind fallback, 0–6 shear null', () => {
    const res = syntheticSounding(
      [
        { p: 1000, h: 100, t: 28, td: 16, u: 0, v: 10 },
        { p: 850, h: 1500, t: 18, td: 10, u: 0, v: 15 },
        { p: 700, h: 3100, t: 8, td: 0, u: 0, v: 20 },
      ],
      1010,
    );
    const kin = modelKinematics(res);
    expect(kin.shear06Kt).toBeNull(); // honest — column never reaches 6 km
    expect(kin.estimatedMotion).toBe(true);
    expect(kin.srh01).not.toBeNull();
    expect(kin.srh03).not.toBeNull();
    expect(kin.motion).not.toBeNull();
  });

  it('deep column: Bunkers RM motion and a real 0–6 km shear', () => {
    // Linear 0→(64/3) kt v-wind from 100 m to 6500 m (6400 m span) with the
    // surface level skipped (psfc=null) → exactly 20 kt at 6000 m AGL.
    const res = syntheticSounding(
      [
        { p: 1000, h: 100, t: 28, td: 16, u: 0, v: 0 },
        { p: 500, h: 6500, t: -12, td: -20, u: 0, v: 64 / 3 },
      ],
      null,
    );
    const kin = modelKinematics(res);
    expect(kin.shear06Kt).toBeCloseTo(20, 1);
    expect(kin.estimatedMotion).toBe(false);
    expect(kin.motion!.spdKt).toBeCloseTo(Math.hypot(7.5 / KT, 10), 0);
  });

  it('modelSoundingToRaob prepends the synthetic surface level at psfc', () => {
    const res = syntheticSounding(
      [
        { p: 1000, h: 100, t: 28, td: 16, u: 0, v: 10 },
        { p: 850, h: 1500, t: 18, td: 10, u: 0, v: 15 },
      ],
      1010,
    );
    const profile = modelSoundingToRaob(res).profile;
    expect(profile[0].pres).toBe(1010);
    expect(profile[0].tmpc).toBe(30);
    expect(profile[0].dwpc).toBe(18);
    // Hypsometric ground height sits BELOW the 1000 hPa surface (~16 m).
    expect(profile[0].hght).not.toBeNull();
    expect(profile[0].hght!).toBeLessThan(100);
    expect(profile[0].hght!).toBeGreaterThan(0);
    // Sorted descending by pressure.
    expect(profile.map((l) => l.pres)).toEqual([1010, 1000, 850]);
  });

  it('estimateSurfaceHeightM works hypsometrically in both directions', () => {
    const levels = [{ p: 1000, h: 100, t: 28, td: 16, u: 0, v: 10 }];
    expect(estimateSurfaceHeightM(levels, null)).toBeNull();
    // psfc above the lowest isobaric pressure → ground BELOW the level.
    const low = estimateSurfaceHeightM(levels, 1010);
    expect(low).not.toBeNull();
    expect(low!).toBeLessThan(100);
    // psfc below it (elevated terrain, e.g. Oklahoma 968 hPa) → ground
    // ABOVE the 1000 hPa surface — extrapolation upward.
    const high = estimateSurfaceHeightM(levels, 990);
    expect(high).not.toBeNull();
    expect(high!).toBeGreaterThan(100);
    // Absurd extrapolation (>3.2 km) is rejected.
    expect(estimateSurfaceHeightM(levels, 600)).toBeNull();
  });
});

describe('freezingLevelM', () => {
  it('interpolates the 0 °C crossing between bracketing levels', () => {
    // 10 °C at 0 m, −5 °C at 1500 m → crossing at 1000 m.
    const levels = [
      { p: 1000, h: 0, t: 10, td: 5, u: null, v: null },
      { p: 850, h: 1500, t: -5, td: -10, u: null, v: null },
    ];
    expect(freezingLevelM(levels)).toBeCloseTo(1000, 3);
  });

  it('is null when the column never crosses 0 °C', () => {
    const warm = [
      { p: 1000, h: 0, t: 10, td: 5, u: null, v: null },
      { p: 850, h: 1500, t: 4, td: 0, u: null, v: null },
    ];
    expect(freezingLevelM(warm)).toBeNull();
  });
});
