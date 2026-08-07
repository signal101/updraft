// Palette mapper tests (Wave 3B): every product ramp's stops, transparency
// floors, clamping, RF handling, and the registry's decode dependencies.

import { describe, expect, it } from "vitest";
import {
  CC_STOPS,
  KDP_STOPS,
  L2_PRODUCTS,
  PHI_STOPS,
  RF_RGBA,
  SW_STOPS,
  VEL_STOPS,
  ZDR_STOPS,
  ccColor,
  kdpColor,
  phiColor,
  stopColor,
  swColor,
  velColor,
  zdrColor,
} from "./products";
import { buildMomentPaletteLut } from "./render";

function hex(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

describe("stopColor ramp mechanics", () => {
  it("hits stops exactly, interpolates midpoints, clamps above the top", () => {
    const stops: Array<[number, string]> = [
      [0, "#000000"],
      [10, "#ff0000"],
      [20, "#ffffff"],
    ];
    expect(stopColor(stops, 0)).toEqual([0, 0, 0, 255]);
    expect(stopColor(stops, 10)).toEqual([255, 0, 0, 255]);
    expect(stopColor(stops, 5)).toEqual([128, 0, 0, 255]); // lerp rounding
    expect(stopColor(stops, 99)).toEqual([255, 255, 255, 255]);
    expect(stopColor(stops, -0.1)[3]).toBe(0); // below ramp → transparent
    expect(stopColor(stops, Number.NaN)[3]).toBe(0);
  });
});

describe("velColor (NWS-style diverging velocity)", () => {
  it("is green inbound, red outbound, near-black at zero", () => {
    const inbound = velColor(-50);
    expect(inbound[1]).toBeGreaterThan(150); // green channel dominates
    expect(inbound[0]).toBeLessThan(60);
    const outbound = velColor(50);
    expect(outbound[0]).toBeGreaterThan(150); // red channel dominates
    expect(outbound[1]).toBeLessThan(60);
    const zero = velColor(0);
    expect(Math.max(zero[0], zero[1], zero[2])).toBeLessThan(40);
    expect(velColor(-200)[3]).toBe(0); // below the ramp → transparent
    expect(velColor(200)).toEqual([...hex("#ff7f7f"), 255]); // clamps above
  });
});

describe("swColor (light→dark blue/violet)", () => {
  it("runs light at 0 kt to dark violet at 32+ kt", () => {
    expect(swColor(0)).toEqual([...hex("#dfe9ff"), 255]);
    expect(swColor(32)).toEqual([...hex("#2a104a"), 255]);
    expect(swColor(40)).toEqual([...hex("#2a104a"), 255]); // clamps
    const mid = swColor(16);
    expect(mid[2]).toBeGreaterThan(mid[0]); // blue-dominant middle
    expect(swColor(-1)[3]).toBe(0);
  });
});

describe("zdrColor (ICD-2620003T table)", () => {
  it("matches the ICD 16-level anchors", () => {
    expect(zdrColor(-4)).toEqual([0x40, 0x40, 0x40, 255]);
    expect(zdrColor(0.25)).toEqual([0x00, 0x00, 0x98, 255]);
    expect(zdrColor(1.0)).toEqual([0x44, 0xff, 0xd2, 255]);
    expect(zdrColor(2.5)).toEqual([0xff, 0x90, 0x45, 255]);
    expect(zdrColor(3.0)).toEqual([0xda, 0x00, 0x00, 255]);
    expect(zdrColor(6.0)).toEqual([0xff, 0xff, 0xff, 255]);
    expect(zdrColor(8.0)).toEqual([0xff, 0xff, 0xff, 255]); // clamps white
    expect(zdrColor(-4.5)[3]).toBe(0); // ICD ND floor
  });
});

describe("ccColor (correlation coefficient)", () => {
  it("is gray/blue low, green→yellow→red high, transparent below 0.70", () => {
    expect(ccColor(0.7)).toEqual([...hex("#9c9c9c"), 255]);
    expect(ccColor(0.9)).toEqual([...hex("#00bb00"), 255]);
    expect(ccColor(0.97)).toEqual([...hex("#ffff00"), 255]);
    expect(ccColor(1.02)).toEqual([...hex("#ff0000"), 255]);
    expect(ccColor(1.05)).toEqual([...hex("#ae0000"), 255]);
    expect(ccColor(0.5)[3]).toBe(0); // clutter floor
  });
});

describe("phiColor + kdpColor", () => {
  it("phi spans a cyclic ramp over 0…360°", () => {
    expect(phiColor(0)).toEqual([...hex("#320096"), 255]);
    expect(phiColor(180)).toEqual([...hex("#00c800"), 255]);
    expect(phiColor(360)).toEqual([...hex("#ff0000"), 255]);
    expect(phiColor(400)).toEqual([...hex("#ff0000"), 255]); // clamp
    expect(phiColor(-5)[3]).toBe(0);
  });

  it("kdp is gray negative, blue→red positive over -2…+8 °/km", () => {
    expect(kdpColor(-2)).toEqual([...hex("#767676"), 255]);
    expect(kdpColor(0)).toEqual([...hex("#0080ff"), 255]);
    expect(kdpColor(1)).toEqual([...hex("#00bb00"), 255]);
    expect(kdpColor(4)).toEqual([...hex("#ff8700"), 255]);
    expect(kdpColor(8)).toEqual([...hex("#f782be"), 255]);
    expect(kdpColor(12)).toEqual([...hex("#f782be"), 255]); // clamp
    expect(kdpColor(-3)[3]).toBe(0);
  });
});

describe("RF (range-folded) handling in the palette LUT", () => {
  it("paints raw word 1 with the ICD purple only for RF products", () => {
    // VEL-style scaling: raw 2..255 → knots.
    const moment = { scale: 2, offset: 129, wordSize: 8 };
    const withRf = buildMomentPaletteLut(moment, velColor, true);
    expect([withRf[4], withRf[5], withRf[6], withRf[7]]).toEqual([...RF_RGBA]);
    const withoutRf = buildMomentPaletteLut(moment, velColor, false);
    expect(withoutRf[7]).toBe(0); // raw 1 transparent
    expect(withRf[3]).toBe(0); // raw 0 (below threshold) stays transparent
  });
});

describe("product registry", () => {
  it("declares decode dependencies for every product", () => {
    expect(L2_PRODUCTS.ref.moments).toEqual(["REF"]);
    expect(L2_PRODUCTS.vel.moments).toEqual(["VEL"]);
    expect(L2_PRODUCTS.srv.moments).toEqual(["VEL"]);
    expect(L2_PRODUCTS.sw.moments).toEqual(["SW"]);
    expect(L2_PRODUCTS.zdr.moments).toEqual(["ZDR"]);
    expect(L2_PRODUCTS.cc.moments).toEqual(["RHO"]);
    expect(L2_PRODUCTS.phi.moments).toEqual(["PHI"]);
    expect(L2_PRODUCTS.kdp.moments).toEqual(["PHI", "REF", "RHO"]); // REF = window, RHO = QC
  });

  it("marks RF-capable products (ICD tables with an RF level)", () => {
    expect(L2_PRODUCTS.vel.rf).toBe(true);
    expect(L2_PRODUCTS.sw.rf).toBe(true);
    expect(L2_PRODUCTS.zdr.rf).toBe(true);
    expect(L2_PRODUCTS.ref.rf).toBe(false);
    expect(L2_PRODUCTS.cc.rf).toBe(false);
  });

  it("keeps every stop ramp ascending", () => {
    for (const [name, stops] of Object.entries({
      VEL_STOPS,
      SW_STOPS,
      ZDR_STOPS,
      CC_STOPS,
      PHI_STOPS,
      KDP_STOPS,
    })) {
      for (let i = 1; i < stops.length; i++) {
        expect(stops[i][0] > stops[i - 1][0], `${name} stop ${i}`).toBe(true);
      }
    }
  });
});
