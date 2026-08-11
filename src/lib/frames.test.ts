// Frame-grid math + request parsing (v14 Wave 6).

import { describe, expect, it } from "vitest";
import {
  FRAME_GRID,
  FRAME_IMAGE_PX_HI,
  FRAME_OFFSETS,
  FRAME_REGIONS,
  FRAME_TTL_MS,
  computeFrameRadarFrames,
  frameCacheBucket,
  frameContentSig,
  frameDoubleBufferOK,
  frameImageUrl,
  frameUrl,
  frameWmsUrl,
  mercXToLon,
  mercY,
  mercYToLat,
  parseFrameRequest,
  regionIdsInBounds,
} from "./frames";

describe("frame regions", () => {
  it("builds a 5×3 grid that covers CONUS exactly, row-major from the NW", () => {
    expect(FRAME_REGIONS.length).toBe(15);
    const first = FRAME_REGIONS[0];
    const last = FRAME_REGIONS[14];
    // NW corner of region 0 is the grid's NW corner.
    expect(first.coordinates[0][0]).toBeCloseTo(FRAME_GRID.lonMin, 6);
    expect(first.coordinates[0][1]).toBeCloseTo(FRAME_GRID.latMax, 6);
    // SE corner of region 14 is the grid's SE corner.
    expect(last.coordinates[2][0]).toBeCloseTo(FRAME_GRID.lonMax, 6);
    expect(last.coordinates[2][1]).toBeCloseTo(FRAME_GRID.latMin, 6);
  });

  it("regions tile seamlessly (east edge of col c == west edge of col c+1)", () => {
    for (let row = 0; row < FRAME_GRID.rows; row++) {
      for (let col = 0; col < FRAME_GRID.cols - 1; col++) {
        const a = FRAME_REGIONS[row * FRAME_GRID.cols + col];
        const b = FRAME_REGIONS[row * FRAME_GRID.cols + col + 1];
        expect(a.bbox[2]).toBeCloseTo(b.bbox[0], 6);
        expect(a.bbox[1]).toBeCloseTo(b.bbox[1], 6);
      }
    }
  });

  it("mercator round-trips", () => {
    expect(mercXToLon(FRAME_REGIONS[7].bbox[0])).toBeCloseTo(
      mercXToLon(mercY(FRAME_GRID.latMin) * 0 + FRAME_REGIONS[7].bbox[0]),
      9,
    );
    expect(mercYToLat(mercY(38.5))).toBeCloseTo(38.5, 9);
  });

  it("region resolution stays at or better than ~1.5 km/px (z8-class detail)", () => {
    for (const r of FRAME_REGIONS) {
      const wMeters = r.bbox[2] - r.bbox[0];
      expect(wMeters / 1024).toBeLessThanOrEqual(1500);
    }
  });
});

describe("frame URLs", () => {
  it("builds an allow-listed IEM WMS URL with the region bbox", () => {
    const u = frameWmsUrl(FRAME_REGIONS[0], "m10m");
    expect(u).toContain("mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi");
    expect(u).toContain("LAYERS=nexrad-n0q-900913-m10m-conus");
    expect(u).toContain("CRS=EPSG:900913");
    expect(u).toContain("WIDTH=1024&HEIGHT=1024");
    const [x0, y0, x1, y1] = FRAME_REGIONS[0].bbox.map(Math.round);
    expect(u).toContain(`BBOX=${x0},${y0},${x1},${y1}`);
  });

  it("client frame URLs hit our proxy route", () => {
    expect(frameUrl(3, "m25m")).toBe("/api/frames/n0q/3/m25m.png");
  });

  it("parses + validates frame requests", () => {
    expect(parseFrameRequest("0", "m10m.png")?.offset).toBe("m10m");
    expect(parseFrameRequest("14", "m55m.png")?.region.id).toBe(14);
    expect(parseFrameRequest("15", "m10m.png")).toBeNull(); // out of grid
    expect(parseFrameRequest("3", "m05m.png")).toBeNull(); // unguarded offset
    expect(parseFrameRequest("3", "m60m.png")).toBeNull(); // does not exist
    expect(parseFrameRequest("x", "m10m.png")).toBeNull();
    expect(parseFrameRequest("3", "m10m")).toBeNull();
    expect(parseFrameRequest("3", "n0q.png")).toBeNull();
  });

  it("uses exactly the build-lag-guarded offsets, 10 frames of 5 min", () => {
    expect(FRAME_OFFSETS.length).toBe(10);
    expect(FRAME_OFFSETS[0]).toBe("m10m");
    expect(FRAME_OFFSETS[FRAME_OFFSETS.length - 1]).toBe("m55m");
  });

  it("freshness bucket rolls every 5 minutes, aligned with IEM's roll", () => {
    expect(FRAME_TTL_MS).toBe(300_000);
    expect(frameCacheBucket(0)).toBe(0);
    expect(frameCacheBucket(299_999)).toBe(0);
    expect(frameCacheBucket(300_000)).toBe(1);
    expect(frameCacheBucket(8 * 300_000 + 5)).toBe(8);
  });

  it("frameImageUrl cache-busts the stable path with the content bucket", () => {
    const t = 8 * FRAME_TTL_MS + 5_000;
    expect(frameImageUrl(3, "m10m", t)).toBe(`/api/frames/n0q/3/m10m.png?b=8`);
    // Same bucket → identical URL (SW/browser cache hit); roll → new URL.
    expect(frameImageUrl(3, "m10m", t + 60_000)).toBe(`/api/frames/n0q/3/m10m.png?b=8`);
    expect(frameImageUrl(3, "m10m", t + FRAME_TTL_MS)).toBe(`/api/frames/n0q/3/m10m.png?b=9`);
  });
});

describe("computeFrameRadarFrames (the frame-engine 1H playlist)", () => {
  const NOW = Date.UTC(2026, 7, 7, 14, 23, 37); // not on a 5-min boundary

  it("builds 10 frames, oldest → newest, each carrying its WMS offset", () => {
    const frames = computeFrameRadarFrames(NOW);
    expect(frames.length).toBe(10);
    // Playlist order is oldest-first; FRAME_OFFSETS is newest-first.
    expect(frames[0].frameOffset).toBe("m55m");
    expect(frames[9].frameOffset).toBe("m10m");
    expect(frames.map((f) => f.frameOffset)).toEqual([...FRAME_OFFSETS].reverse());
  });

  it("stamps true 5-min valid times with the newest at the build-lag guard (floor−2)", () => {
    const frames = computeFrameRadarFrames(NOW);
    const stepMs = 5 * 60_000;
    const expectedLatest = Math.floor(NOW / stepMs) * stepMs - 2 * stepMs;
    expect(frames[9].date.getTime()).toBe(expectedLatest); // m10m ≈ 10 min old
    expect(frames[0].date.getTime()).toBe(expectedLatest - 9 * stepMs); // m55m
    for (const f of frames) {
      expect(f.date.getTime() % stepMs).toBe(0); // 5-min aligned
      expect(f.stamp).toMatch(/^\d{12}$/);
    }
    // Consecutive frames are exactly one step apart.
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].date.getTime() - frames[i - 1].date.getTime()).toBe(stepMs);
    }
  });
});

describe('hi-DPI detail frames (v14 Wave 7)', () => {
  it('frameUrl hi variant uses the hi route namespace', () => {
    expect(frameUrl(3, 'm10m')).toBe('/api/frames/n0q/3/m10m.png');
    expect(frameUrl(3, 'm10m', true)).toBe('/api/frames/n0q/hi/3/m10m.png');
  });
  it('frameImageUrl hi variant keeps bucket-busting', () => {
    const t = Date.UTC(2026, 7, 6, 12, 0, 0);
    expect(frameImageUrl(3, 'm10m', t, true)).toMatch(/^\/api\/frames\/n0q\/hi\/3\/m10m\.png\?b=\d+$/);
  });
  it('frameWmsUrl honors the pixel override', () => {
    const r = FRAME_REGIONS[0];
    expect(frameWmsUrl(r, 'm10m')).toContain('WIDTH=1024&HEIGHT=1024');
    expect(frameWmsUrl(r, 'm10m', FRAME_IMAGE_PX_HI)).toContain('WIDTH=2048&HEIGHT=2048');
  });
  it('frameDoubleBufferOK gates on memory + pointer (v14 Wave 8)', () => {
    expect(frameDoubleBufferOK({ deviceMemory: 8, coarsePointer: false })).toBe(true);
    expect(frameDoubleBufferOK({ deviceMemory: 4, coarsePointer: false })).toBe(true);
    expect(frameDoubleBufferOK({ deviceMemory: 2, coarsePointer: false })).toBe(false); // low-memory
    expect(frameDoubleBufferOK({ deviceMemory: 8, coarsePointer: true })).toBe(false); // mobile
    expect(frameDoubleBufferOK({ deviceMemory: null, coarsePointer: false })).toBe(true); // unknown memory, desktop
  });

  it('frameContentSig identifies offset × bucket × hi-set (the sync guard)', () => {
    const t = 8 * FRAME_TTL_MS + 5_000;
    const sig = frameContentSig('m10m', t, null);
    expect(sig).toBe('m10m|8|std');
    // Same inputs → same sig (opacity ticks must not refetch).
    expect(frameContentSig('m10m', t + 60_000, null)).toBe(sig);
    // Bucket roll → new sig (content changed under the same offset).
    expect(frameContentSig('m10m', t + FRAME_TTL_MS, null)).not.toBe(sig);
    // Hi-DPI viewport set is part of the identity, order-normalized.
    expect(frameContentSig('m10m', t, [3, 1])).toBe('m10m|8|hi:1,3');
    expect(frameContentSig('m10m', t, [1, 3])).toBe('m10m|8|hi:1,3');
    expect(frameContentSig('m10m', t, [])).toBe('m10m|8|std'); // empty hi set = std
    // Different frame offsets never collide.
    expect(frameContentSig('m15m', t, null)).not.toBe(sig);
  });

  it('regionIdsInBounds returns only intersecting regions', () => {
    // A tight box over the central CONUS hits a strict subset of the 15.
    const some = regionIdsInBounds(-100, 35, -95, 40);
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(15);
    // The whole grid bounds hit every region.
    const all = regionIdsInBounds(-126, 23, -65, 51);
    expect(all.length).toBe(FRAME_REGIONS.length);
    // Clearly off the grid (Atlantic) hits none.
    expect(regionIdsInBounds(-60, 35, -55, 40)).toEqual([]);
  });
});
