// Disc-quad math for the L2 single-image loop frames (T2): the server
// (api/l2/render.ts renderDisc) and the client (LiveMap.tsx) both derive
// the georeferencing from these helpers, so the tests pin the formula down
// — bbox contains the full great-circle disc at every NEXRAD latitude, the
// pixel mapping is linear in longitude and in MERCATOR latitude (the
// MapLibre ImageSource alignment invariant), and the URL shape is stable.

import { describe, expect, it } from 'vitest';
import {
  L2_DISC_EARTH_R_M,
  L2_DISC_MARGIN,
  L2_DISC_RANGE_M,
  L2_DISC_SIZE,
  discPixelLat,
  discPixelLon,
  discQuad,
  discQuadCoordinates,
  l2DiscUrl,
  mercatorLat,
  mercatorY,
} from './l2-disc';

const KOHX = { lat: 36.247, lon: -86.563 };
const DEG = Math.PI / 180;

/** Spherical destination point at `rangeM` on azimuth `azDeg` (great circle). */
function destination(lat: number, lon: number, rangeM: number, azDeg: number): { lat: number; lon: number } {
  const δ = rangeM / L2_DISC_EARTH_R_M;
  const θ = azDeg * DEG;
  const φ1 = lat * DEG;
  const λ1 = lon * DEG;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: φ2 / DEG, lon: λ2 / DEG };
}

describe('discQuad', () => {
  it('is symmetric around the site and margin-scaled', () => {
    const q = discQuad(KOHX.lat, KOHX.lon);
    const dLat = (L2_DISC_RANGE_M / L2_DISC_EARTH_R_M / DEG) * L2_DISC_MARGIN;
    expect(q.north - KOHX.lat).toBeCloseTo(dLat, 12);
    expect(KOHX.lat - q.south).toBeCloseTo(dLat, 12);
    expect(q.east - KOHX.lon).toBeCloseTo(dLat / Math.cos(KOHX.lat * DEG), 12);
    expect(KOHX.lon - q.west).toBeCloseTo(dLat / Math.cos(KOHX.lat * DEG), 12);
  });

  it('contains the full 300 km great-circle disc at NEXRAD latitudes', () => {
    // Sample the disc rim at 5° azimuth steps for a spread of real site
    // latitudes (Key West → Fairbanks): every rim point must sit INSIDE the
    // quad, or the disc would clip at the image edge.
    for (const lat of [24.6, 33.2, 36.2, 45.0, 58.0, 64.8, 71.0]) {
      const q = discQuad(lat, -97.0);
      for (let az = 0; az < 360; az += 5) {
        const p = destination(lat, -97.0, L2_DISC_RANGE_M, az);
        expect(p.lat, `lat ${lat} az ${az}`).toBeGreaterThan(q.south);
        expect(p.lat, `lat ${lat} az ${az}`).toBeLessThan(q.north);
        expect(p.lon, `lon ${lat} az ${az}`).toBeGreaterThan(q.west);
        expect(p.lon, `lon ${lat} az ${az}`).toBeLessThan(q.east);
      }
    }
  });

  it('stays inside the valid web-mercator band', () => {
    // Highest NEXRAD latitude (Barrow/Utqiaġvik vicinity ~71°) + margin.
    const q = discQuad(71.3, -156.8);
    expect(q.north).toBeLessThan(80);
  });

  it('honors a custom range', () => {
    const q = discQuad(KOHX.lat, KOHX.lon, 150_000);
    expect(q.north - KOHX.lat).toBeCloseTo(((150_000 / L2_DISC_EARTH_R_M) / DEG) * L2_DISC_MARGIN, 12);
  });
});

describe('disc pixel mapping (web-mercator alignment)', () => {
  const q = discQuad(KOHX.lat, KOHX.lon);

  it('maps pixel edges onto the quad edges', () => {
    expect(discPixelLon(q, 0)).toBeCloseTo(q.west, 12);
    expect(discPixelLon(q, L2_DISC_SIZE)).toBeCloseTo(q.east, 12);
    expect(discPixelLat(q, 0)).toBeCloseTo(q.north, 12);
    expect(discPixelLat(q, L2_DISC_SIZE)).toBeCloseTo(q.south, 12);
  });

  it('is linear in longitude', () => {
    const a = discPixelLon(q, 256);
    const b = discPixelLon(q, 512);
    const c = discPixelLon(q, 768);
    expect(b - a).toBeCloseTo(c - b, 12);
  });

  it('is linear in MERCATOR y, not latitude (the ImageSource invariant)', () => {
    const myN = mercatorY(q.north);
    const myS = mercatorY(q.south);
    const mid = discPixelLat(q, L2_DISC_SIZE / 2);
    // Midpoint row = mercator midpoint of the quad, exactly what MapLibre's
    // linear-between-corners image mapping produces.
    expect(mercatorY(mid)).toBeCloseTo((myN + myS) / 2, 10);
    // …and that differs measurably from the arithmetic latitude midpoint.
    expect(Math.abs(mid - (q.north + q.south) / 2)).toBeGreaterThan(1e-4);
  });

  it('mercatorY/mercatorLat round-trip', () => {
    for (const lat of [-60, 0, 36.247, 71]) {
      expect(mercatorLat(mercatorY(lat))).toBeCloseTo(lat, 10);
    }
  });

  it('the site maps to the quad center pixel column', () => {
    // Longitude mapping is linear and symmetric → the site's column is the
    // exact image center (the row is the mercator center, near it).
    const px = ((KOHX.lon - q.west) / (q.east - q.west)) * L2_DISC_SIZE;
    expect(px).toBeCloseTo(L2_DISC_SIZE / 2, 9);
  });
});

describe('discQuadCoordinates', () => {
  it('emits MapLibre corner order: TL, TR, BR, BL', () => {
    const q = discQuad(KOHX.lat, KOHX.lon);
    expect(discQuadCoordinates(q)).toEqual([
      [q.west, q.north],
      [q.east, q.north],
      [q.east, q.south],
      [q.west, q.south],
    ]);
  });
});

describe('l2DiscUrl', () => {
  it('builds the single-image frame URL, vol-pinned for loop frames', () => {
    expect(l2DiscUrl('kohx', 'ref', 1, '20260804_1659')).toBe(
      '/api/l2/KOHX/ref/1/disc.webp?vol=20260804_1659',
    );
    expect(l2DiscUrl('KOHX', 'vel', 2)).toBe('/api/l2/KOHX/vel/2/disc.webp');
  });
});
