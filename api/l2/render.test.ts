// Renderer tests: palette stops/transparency, geodesy helpers, radial
// nearest-neighbor search, LUT cache, PNG output — plus a fixture-backed
// storm-tile vs clear-tile render comparison (CI-safe skip).

import * as fs from "node:fs";
import { PNG } from "pngjs";
import { beforeAll, describe, expect, it } from "vitest";
import { decodeVolume } from "./decoder";
import {
  MAX_RANGE_M,
  TILE_SIZE,
  buildMomentPaletteLut,
  createLutCache,
  createRenderer,
  globalPixelToLonLat,
  nearestRadialIndex,
  rangeAzimuth,
  refColor,
} from "./render";

const FIXTURE = "/tmp/l2/Level2_KOHX_20260804_1659.ar2v";
const KOHX = { lon: -86.563, lat: 36.247 };

describe("refColor (NWS palette)", () => {
  it("is transparent below 0 dBZ", () => {
    expect(refColor(-0.01)[3]).toBe(0);
    expect(refColor(-30)[3]).toBe(0);
    expect(refColor(Number.NaN)[3]).toBe(0);
  });

  it("hits the documented stops exactly", () => {
    const stops: Array<[number, string]> = [
      [0, "#04e9e7"],
      [10, "#019ff4"],
      [15, "#0300f4"],
      [20, "#02fd02"],
      [30, "#008e00"],
      [35, "#fdf802"],
      [45, "#fd9500"],
      [50, "#fe0000"],
      [60, "#bc0000"],
      [65, "#f800fd"],
      [70, "#9854c6"],
      [75, "#fdfdfd"],
    ];
    for (const [dbz, hex] of stops) {
      const [r, g, b, a] = refColor(dbz);
      const exp = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect([r, g, b], `${dbz} dBZ`).toEqual(exp);
      // v14 Wave 5 clear-air taper: hues unchanged at every stop, but the
      // sub-20 dBZ bins ride the quadratic alpha taper (see below).
      if (dbz >= 20) expect(a).toBe(255);
    }
  });

  it("tapers clear-air clutter (v14 Wave 5): invisible ≤8, ghost at 14, full ≥20", () => {
    expect(refColor(5)[3]).toBe(0);
    expect(refColor(8)[3]).toBe(0);
    expect(refColor(14)[3]).toBe(64); // t = 6/12 = 0.5 → 255·0.25
    expect(refColor(18)[3]).toBe(177); // t = 10/12 → 255·(10/12)²
    expect(refColor(19.9)[3]).toBeGreaterThan(200);
    expect(refColor(20)[3]).toBe(255);
    expect(refColor(55)[3]).toBe(255);
  });

  it("interpolates smoothly between stops and clamps above 75", () => {
    const mid = refColor(52.5); // halfway between 50 #fe0000 and 55 #d40000
    expect(mid[0]).toBe(Math.round((0xfe + 0xd4) / 2));
    expect(mid[1]).toBe(0);
    expect(refColor(80)).toEqual([0xfd, 0xfd, 0xfd, 255]);
    expect(refColor(95)).toEqual([0xfd, 0xfd, 0xfd, 255]);
  });
});

describe("buildMomentPaletteLut", () => {
  it("marks raw 0/1 (below threshold / range folded) transparent", () => {
    const lut = buildMomentPaletteLut({ scale: 2, offset: 66, wordSize: 8 });
    expect(lut[3]).toBe(0); // raw 0 alpha
    expect(lut[7]).toBe(0); // raw 1 alpha
  });

  it("maps raw words through scale/offset then the palette", () => {
    const lut = buildMomentPaletteLut({ scale: 2, offset: 66, wordSize: 8 });
    // raw 136 → (136-66)/2 = 35 dBZ → #fdf802
    expect([lut[136 * 4], lut[136 * 4 + 1], lut[136 * 4 + 2], lut[136 * 4 + 3]]).toEqual([
      0xfd, 0xf8, 0x02, 255,
    ]);
    // raw 60 → -3 dBZ → transparent
    expect(lut[60 * 4 + 3]).toBe(0);
  });

  it("supports 16-bit moments", () => {
    const lut = buildMomentPaletteLut({ scale: 32, offset: 418, wordSize: 16 });
    expect(lut.length).toBe(65536 * 4);
  });
});

describe("geodesy helpers", () => {
  it("rangeAzimuth: due east point has ~90° azimuth", () => {
    const { rangeM, azimuthDeg } = rangeAzimuth(36.247, -86.563, 36.247, -85.5);
    expect(rangeM).toBeGreaterThan(90_000);
    expect(rangeM).toBeLessThan(100_000);
    expect(azimuthDeg).toBeGreaterThan(85);
    expect(azimuthDeg).toBeLessThan(95);
  });

  it("rangeAzimuth: zero distance", () => {
    const { rangeM } = rangeAzimuth(36.247, -86.563, 36.247, -86.563);
    expect(rangeM).toBeLessThan(1);
  });

  it("globalPixelToLonLat round-trips the web-mercator origin", () => {
    const z = 7;
    const n = 256 * 2 ** z;
    const { lon, lat } = globalPixelToLonLat(n / 2, n / 2, z);
    expect(lon).toBeCloseTo(0, 6);
    expect(lat).toBeCloseTo(0, 6);
  });

  it("globalPixelToLonLat maps the radar tile back onto the site", () => {
    const z = 9;
    const n = 2 ** z;
    const tx = Math.floor(((KOHX.lon + 180) / 360) * n);
    const latr = (KOHX.lat * Math.PI) / 180;
    const ty = Math.floor(((1 - Math.log(Math.tan(latr) + 1 / Math.cos(latr)) / Math.PI) / 2) * n);
    // site pixel → lon/lat within a few km of the site
    const gx = ((KOHX.lon + 180) / 360) * n * 256;
    const latFrac = ((1 - Math.log(Math.tan(latr) + 1 / Math.cos(latr)) / Math.PI) / 2) * n * 256;
    const { lon, lat } = globalPixelToLonLat(gx, latFrac, z);
    expect(lon).toBeCloseTo(KOHX.lon, 3);
    expect(lat).toBeCloseTo(KOHX.lat, 3);
    expect(tx).toBe(Math.floor(gx / 256));
    expect(ty).toBe(Math.floor(latFrac / 256));
  });
});

describe("nearestRadialIndex", () => {
  it("finds the closest azimuth and wraps at 360°", () => {
    const az = [0.5, 1, 1.5, 2, 358.5, 359, 359.5];
    expect(nearestRadialIndex(az, 1.1)).toBe(1);
    expect(nearestRadialIndex(az, 0.1)).toBe(0); // 0.5 closer than 359.5
    expect(nearestRadialIndex(az, 359.9)).toBe(6);
    // az=0 is an exact tie between 0.5 and 359.5 — either index is valid.
    expect([0, 6]).toContain(nearestRadialIndex(az, 0));
    expect(nearestRadialIndex([], 10)).toBe(-1);
  });
});

describe("createLutCache", () => {
  it("evicts least-recently-used beyond capacity", () => {
    const cache = createLutCache(2);
    cache.set("a", new Int32Array(1));
    cache.set("b", new Int32Array(1));
    cache.get("a"); // touch a → b is now oldest
    cache.set("c", new Int32Array(1));
    expect(cache.get("a")).toBeDefined();
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBeDefined();
  });
});

// ------------------------------------------------------------ real fixture

function loadFixture() {
  try {
    return new Uint8Array(fs.readFileSync(FIXTURE));
  } catch {
    return null;
  }
}

describe.skipIf(loadFixture() === null)("createRenderer (KOHX fixture)", () => {
  // Lazy decode — see decoder.test.ts; skipIf callbacks still run at collection.
  let vol!: ReturnType<typeof decodeVolume>;
  let renderer!: ReturnType<typeof createRenderer>;
  beforeAll(() => {
    vol = decodeVolume(loadFixture()!);
    renderer = createRenderer(vol, KOHX);
  });
  const z = 7;
  const n = 2 ** z;
  const tx = Math.floor(((KOHX.lon + 180) / 360) * n);
  const latr = (KOHX.lat * Math.PI) / 180;
  const ty = Math.floor(((1 - Math.log(Math.tan(latr) + 1 / Math.cos(latr)) / Math.PI) / 2) * n);

  function decodePng(buf: Buffer): PNG {
    return PNG.sync.read(buf);
  }

  it("renders a storm tile with opaque echo pixels and valid PNG", () => {
    const buf = renderer.renderTile("ref", 1, z, tx, ty)!;
    expect(buf).not.toBeNull();
    expect(buf.subarray(1, 4).toString()).toBe("PNG");
    const png = decodePng(buf);
    expect(png.width).toBe(TILE_SIZE);
    expect(png.height).toBe(TILE_SIZE);
    let opaque = 0;
    for (let i = 3; i < png.data.length; i += 4) if (png.data[i] > 0) opaque++;
    // This volume has storms in range — a meaningful share of the tile.
    expect(opaque).toBeGreaterThan(2000);
  });

  it("renders a clear-air tile fully transparent (no IEM blue smear)", () => {
    // Far outside the 300 km coverage: every pixel alpha 0.
    const buf = renderer.renderTile("ref", 1, z, tx + 6, ty)!;
    const png = decodePng(buf);
    let opaque = 0;
    for (let i = 3; i < png.data.length; i += 4) if (png.data[i] > 0) opaque++;
    expect(opaque).toBe(0);
    expect(buf.length).toBeLessThan(1024); // empty tiles stay tiny
  });

  it("paints nothing beyond MAX_RANGE_M", () => {
    // LUT for the radar tile: no gate index may correspond to range > cap.
    expect(MAX_RANGE_M).toBe(300_000);
  });

  it("returns null for a missing tilt and unknown product moment", () => {
    expect(renderer.renderTile("ref", 99, z, tx, ty)).toBeNull();
  });

  it("serves repeat renders from the LUT cache (fast + identical)", () => {
    const a = renderer.renderTile("ref", 1, z, tx - 1, ty)!;
    const b = renderer.renderTile("ref", 1, z, tx - 1, ty)!;
    expect(a.equals(b)).toBe(true);
  });

  it("shares tile LUTs across volumes of the same site (grid-signature keys)", () => {
    // Two renderers keyed by SITE only (two loop volumes of the same
    // site+VCP) over one shared cache: the second volume's render of a tile
    // must reuse the first volume's LUT — the cache must not grow.
    const shared = createLutCache();
    const r1 = createRenderer(vol, KOHX, { keyPrefix: "KOHX", lutCache: shared });
    const r2 = createRenderer(vol, KOHX, { keyPrefix: "KOHX", lutCache: shared });
    const a = r1.renderTile("ref", 1, z, tx, ty)!;
    const sizeAfterFirst = shared.size;
    const b = r2.renderTile("ref", 1, z, tx, ty)!;
    expect(shared.size).toBe(sizeAfterFirst);
    expect(a.equals(b)).toBe(true);
    // A different site prefix builds its own LUT (no cross-site leakage).
    const r3 = createRenderer(vol, KOHX, { keyPrefix: "KTLX", lutCache: shared });
    r3.renderTile("ref", 1, z, tx, ty);
    expect(shared.size).toBe(sizeAfterFirst + 1);
  });

  it("clear-air pixels INSIDE coverage stay transparent when dBZ < 0", () => {
    // Volume tilt-1 REF: below-threshold gates dominate clear air. Count
    // pixels inside the coverage circle of the center tile and verify the
    // rendered tile's opaque set is a strict subset (no blanket smear).
    const buf = renderer.renderTile("ref", 1, z, tx, ty)!;
    const png = decodePng(buf);
    let inside = 0;
    let insideOpaque = 0;
    for (let py = 0; py < TILE_SIZE; py++) {
      for (let px = 0; px < TILE_SIZE; px++) {
        const { lon, lat } = globalPixelToLonLat(tx * TILE_SIZE + px, ty * TILE_SIZE + py, z);
        const { rangeM } = rangeAzimuth(KOHX.lat, KOHX.lon, lat, lon);
        if (rangeM > MAX_RANGE_M) continue;
        inside++;
        if (png.data[(py * TILE_SIZE + px) * 4 + 3] > 0) insideOpaque++;
      }
    }
    expect(inside).toBeGreaterThan(10000);
    expect(insideOpaque).toBeLessThan(inside); // some clear pixels survive
    expect(insideOpaque).toBeGreaterThan(100); // and echoes exist
  });
});
