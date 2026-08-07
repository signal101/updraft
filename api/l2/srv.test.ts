// SRV tests: the exact azimuthal storm-motion correction
// (V_sr = V_radial − |SM|·cos(az − az_SM)), the synthetic-moment build, the
// Bunkers-from-sounding provider, and the per-site+hour cache.

import { describe, expect, it } from "vitest";
import type { L2Cut } from "./decoder";
import { momentValue } from "./decoder";
import {
  SRV_QUANT_OFFSET,
  SRV_QUANT_SCALE,
  createStormMotionCache,
  deriveSrvMoment,
  motionFromUV,
  stormMotionFromSounding,
  stormMotionRadial,
  subtractStormMotion,
} from "./srv";

describe("stormMotionRadial / subtractStormMotion (azimuthal correction)", () => {
  it("subtracts the full speed looking along the motion, zero across it", () => {
    // Storm moving due NORTH at 20 kt (v = +20).
    const m = motionFromUV(0, 20);
    expect(m.dir).toBeCloseTo(0, 6);
    expect(m.spdKt).toBeCloseTo(20, 6);
    // Beam pointing north (az 0): outbound radial component +20 → V−20.
    expect(subtractStormMotion(35, 0, m)).toBeCloseTo(15, 6);
    // Beam pointing south (az 180): radial component −20 → V+20.
    expect(subtractStormMotion(35, 180, m)).toBeCloseTo(55, 6);
    // Beams east/west: motion is perpendicular → unchanged.
    expect(subtractStormMotion(35, 90, m)).toBeCloseTo(35, 6);
    expect(subtractStormMotion(35, 270, m)).toBeCloseTo(35, 6);
  });

  it("equals |SM|·cos(az − az_SM) for an oblique motion vector", () => {
    // Motion toward 060° at 25 kt.
    const dir = (60 * Math.PI) / 180;
    const m = motionFromUV(25 * Math.sin(dir), 25 * Math.cos(dir));
    expect(m.dir).toBeCloseTo(60, 4);
    for (const az of [0, 45, 60, 120, 240, 330]) {
      const expect_ = 25 * Math.cos(((az - 60) * Math.PI) / 180);
      expect(stormMotionRadial(m, az)).toBeCloseTo(expect_, 6);
    }
  });

  it("recovers the true storm-relative flow of a translating couplet", () => {
    // Synthetic: a stationary velocity field V0(az) = 30·sin(az) observed
    // from a storm moving east at 15 kt: measured V = V0 + 15·sin(az).
    // SRV must recover V0 exactly.
    const m = motionFromUV(15, 0); // moving toward 090°
    for (const az of [10, 80, 170, 260, 350]) {
      const v0 = 30 * Math.sin((az * Math.PI) / 180);
      const measured = v0 + stormMotionRadial(m, az);
      expect(subtractStormMotion(measured, az, m)).toBeCloseTo(v0, 6);
    }
  });
});

function fakeVelCut(): L2Cut {
  // 4 radials (az 0/90/180/270), 8 gates, VEL wordSize 8, value = raw−129 kt.
  const azimuths = [0, 90, 180, 270];
  const rows = azimuths.map(() => {
    const row = new Uint8Array(8);
    for (let g = 0; g < 8; g++) row[g] = 129 + 30; // +30 kt everywhere
    row[7] = 0; // nodata last gate
    return row;
  });
  return {
    cut: 2,
    elevationAngle: 0.5,
    radialCount: 4,
    azimuths,
    radials: azimuths.map((a, i) => ({
      azimuth: a,
      elevation: 0.5,
      azimuthNumber: i + 1,
      radialStatus: 0,
      timeMs: 0,
      dateDays: 0,
    })),
    moments: {
      VEL: {
        name: "VEL",
        scale: 1,
        offset: 129,
        wordSize: 8,
        numGates: 8,
        firstGate: 250,
        gateSpacing: 250,
        snrThreshold: 0,
        data: rows,
      },
    },
    gateSpacing: 250,
    firstGate: 250,
  };
}

describe("deriveSrvMoment", () => {
  it("applies the per-radial correction and quantizes losslessly-ish", () => {
    const m = motionFromUV(0, 20); // north at 20 kt
    const d = deriveSrvMoment(fakeVelCut(), m)!;
    expect(d).not.toBeNull();
    expect(d.wordSize).toBe(16);
    // az 0 radial: 30 − 20 = +10 kt
    expect(momentValue(d.data[0][0], SRV_QUANT_SCALE, SRV_QUANT_OFFSET)).toBeCloseTo(10, 2);
    // az 90: unchanged +30
    expect(momentValue(d.data[1][0], SRV_QUANT_SCALE, SRV_QUANT_OFFSET)).toBeCloseTo(30, 2);
    // az 180: 30 + 20 = 50
    expect(momentValue(d.data[2][0], SRV_QUANT_SCALE, SRV_QUANT_OFFSET)).toBeCloseTo(50, 2);
    // nodata stays nodata
    expect(d.data[0][7]).toBe(0);
  });
});

describe("stormMotionFromSounding + cache", () => {
  const veering = { ok: true as const, levels: [] as never[] };

  it("computes a Bunkers RM from a veering HRRR-like sounding", async () => {
    // 0–6 km: southerly 20 kt at sfc → westerly 40 kt at 6 km (classic
    // veering profile; RM = mean + deviant right of shear).
    const levels = [
      { p: 1000, h: 100, t: 20, td: 15, u: 0, v: 20 },
      { p: 925, h: 800, t: 18, td: 14, u: 3.5, v: 26 },
      { p: 850, h: 1500, t: 15, td: 12, u: 8.7, v: 30 },
      { p: 700, h: 3100, t: 8, td: 5, u: 21, v: 30 },
      { p: 500, h: 5700, t: -5, td: -10, u: 36, v: 26 },
      { p: 400, h: 7300, t: -15, td: -20, u: 42, v: 20 },
    ];
    const soundingFn = (() => Promise.resolve({ ok: true, levels })) as never;
    const motion = await stormMotionFromSounding(36.2, -86.5, { soundingFn });
    expect(motion).not.toBeNull();
    expect(motion!.spdKt).toBeGreaterThan(10);
    expect(motion!.spdKt).toBeLessThan(60);
    // RM deviates RIGHT of the 0–6 km shear: mean wind here is toward
    // ~36°, the shear points ~east, so the deviant push is southward and
    // the RM lands between the mean wind and due east (verified 58°).
    expect(motion!.dir).toBeGreaterThan(20);
    expect(motion!.dir).toBeLessThan(100);
    void veering;
  });

  it("returns null for a failed sounding and caches per site+hour", async () => {
    let calls = 0;
    const failFn = (() => {
      calls++;
      return Promise.resolve({ ok: false, reason: "nope" });
    }) as never;
    const cache = createStormMotionCache({ soundingFn: failFn, now: () => 1_000_000 });
    expect(await cache.get("KOHX", 36.2, -86.5)).toBeNull();
    expect(await cache.get("KOHX", 36.2, -86.5)).toBeNull();
    expect(calls).toBe(1); // cached, even for the null verdict
  });
});
