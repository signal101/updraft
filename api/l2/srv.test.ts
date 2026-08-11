// SRV tests: the exact azimuthal storm-motion correction
// (V_sr = V_radial − |SM|·cos(az − az_SM)), the synthetic-moment build, the
// Bunkers-from-sounding provider, and the per-site+hour cache.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RaobProfile } from "../../contracts/raob";
import type { L2Cut } from "./decoder";
import { momentValue } from "./decoder";
import {
  SRV_QUANT_OFFSET,
  SRV_QUANT_SCALE,
  bunkersRightMoverKt,
  createStormMotionCache,
  deriveSrvMoment,
  motionFromUV,
  stormMotionFromSounding,
  stormMotionRadial,
  subtractStormMotion,
  windColumnFromProfile,
} from "./srv";
import type { RaobSoundingFn } from "./srv";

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

describe("Bunkers RM from OBSERVED soundings", () => {
  // Real IEM raob.py KOUN 2026-07-30T00:00:00Z response.
  const fixtureProfile: RaobProfile = JSON.parse(
    readFileSync(new URL("../../src/lib/raob-fixture.json", import.meta.url), "utf8"),
  ).profiles[0];

  it("windColumnFromProfile builds an AGL column, skipping null-wind rows", () => {
    const col = windColumnFromProfile(fixtureProfile);
    expect(col.length).toBeGreaterThan(5);
    expect(col[0].agl).toBeCloseTo(0, 0);
    for (let i = 1; i < col.length; i++) expect(col[i].agl).toBeGreaterThan(col[i - 1].agl);
    // Null-wind rows (e.g. the 965 hPa level in this fixture) are dropped.
    const usable = fixtureProfile.profile.filter((l) => l.hght != null && l.drct != null && l.sknt != null);
    expect(col.length).toBe(usable.length);
  });

  it("matches SHARPpy's Bunkers RM for the real KOUN fixture", () => {
    // Ground truth: vendor/sharppy non_parcel_bunkers_motion on this exact
    // profile gives RM u=−10.6, v=−6.6 kt → toward 238° at 12.4 kt.
    // (SHARPpy pressure-weights over MSL heights; this port integrates
    // 100 m AGL steps, so agreement within a few degrees / knots is the
    // honest bar.)
    const rm = bunkersRightMoverKt(windColumnFromProfile(fixtureProfile))!;
    expect(rm).not.toBeNull();
    const m = motionFromUV(rm.uKt, rm.vKt);
    expect(m.dir).toBeGreaterThan(220);
    expect(m.dir).toBeLessThan(255);
    expect(m.spdKt).toBeGreaterThan(8);
    expect(m.spdKt).toBeLessThan(17);
  });

  it("stormMotionFromSounding drives the RM through the RAOB injection seam", async () => {
    const soundingFn: RaobSoundingFn = () => Promise.resolve(fixtureProfile);
    const motion = await stormMotionFromSounding(35.23, -97.46, { soundingFn });
    expect(motion).not.toBeNull();
    expect(motion!.spdKt).toBeGreaterThan(5);
    expect(motion!.spdKt).toBeLessThan(30);
  });

  it("computes a Bunkers RM from a classic veering profile", () => {
    // 0–6 km: southerly 20 kt at sfc → westerly 40 kt at 6 km.
    const uv = (u: number, v: number) => ({
      drct: (((Math.atan2(-u, -v) * 180) / Math.PI) + 360) % 360,
      sknt: Math.hypot(u, v),
    });
    const mk = (pres: number, hght: number, u: number, v: number) => ({
      pres, hght, tmpc: 10, dwpc: 5, ...uv(u, v),
    });
    const profile: RaobProfile = {
      station: "KTST",
      valid: "2026-08-03T00:00:00Z",
      profile: [
        mk(1000, 100, 0, 20),
        mk(925, 800, 3.5, 26),
        mk(850, 1500, 8.7, 30),
        mk(700, 3100, 21, 30),
        mk(500, 5700, 36, 26),
        mk(400, 7300, 42, 20),
      ],
    };
    const rm = bunkersRightMoverKt(windColumnFromProfile(profile))!;
    const m = motionFromUV(rm.uKt, rm.vKt);
    expect(m.spdKt).toBeGreaterThan(10);
    expect(m.spdKt).toBeLessThan(60);
    // RM deviates RIGHT of the 0–6 km shear: mean wind is toward ~36°,
    // the shear points ~east, so the deviant push is southward.
    expect(m.dir).toBeGreaterThan(20);
    expect(m.dir).toBeLessThan(100);
  });

  it("returns null for a missing sounding and caches per site+hour", async () => {
    let calls = 0;
    const failFn: RaobSoundingFn = () => {
      calls++;
      return Promise.resolve(null);
    };
    const cache = createStormMotionCache({ soundingFn: failFn, now: () => 1_000_000 });
    expect(await cache.get("KOHX", 36.2, -86.5)).toBeNull();
    expect(await cache.get("KOHX", 36.2, -86.5)).toBeNull();
    expect(calls).toBe(1); // cached, even for the null verdict
  });

  it("returns null when the soundingFn throws (fail-soft → raw-velocity SRV)", async () => {
    const boom: RaobSoundingFn = () => Promise.reject(new Error("iem down"));
    expect(await stormMotionFromSounding(35.23, -97.46, { soundingFn: boom })).toBeNull();
  });
});
