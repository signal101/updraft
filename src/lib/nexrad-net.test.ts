import { describe, expect, it } from 'vitest';
import { NEXRAD_SITES } from './nexrad-sites';
import {
  COVERAGE_RADIUS_KM,
  COVERAGE_VERTICES,
  buildCoverageRings,
  circleRing,
  haversineKm,
  nearestNetSite,
  normalizeNetSites,
} from './nexrad-net';
import type { NexradNetSite } from './nexrad-net';

const SITES: NexradNetSite[] = [
  { id4: 'KTLX', name: 'Oklahoma City', wfo: 'OUN', lon: -97.278, lat: 35.333 },
  { id4: 'KAMA', name: 'Amarillo', wfo: 'AMA', lon: -101.709, lat: 35.233 },
  { id4: 'KBOX', name: 'Boston', wfo: 'BOX', lon: -71.137, lat: 41.956 },
];

describe('coverage ring generation (230 km, 64-vertex)', () => {
  it('one ring LineString per site, properties carry the site id', () => {
    const fc = buildCoverageRings(SITES);
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features).toHaveLength(SITES.length);
    expect(fc.features[0].geometry.type).toBe('LineString');
    expect(fc.features[0].properties?.id4).toBe('KTLX');
  });

  it('ring is closed with vertices+1 positions (first === last)', () => {
    const ring = circleRing(-97.278, 35.333);
    expect(ring).toHaveLength(COVERAGE_VERTICES + 1);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('every vertex sits ~230 km from the site (great-circle)', () => {
    const lon = -97.278;
    const lat = 35.333;
    for (const [x, y] of circleRing(lon, lat)) {
      const d = haversineKm(lat, lon, y, x);
      expect(d).toBeGreaterThan(COVERAGE_RADIUS_KM - 0.5);
      expect(d).toBeLessThan(COVERAGE_RADIUS_KM + 0.5);
    }
  });
});

describe('nearest-site haversine', () => {
  it('known distance: KTLX → KAMA ≈ 402 km', () => {
    const d = haversineKm(35.333, -97.278, 35.233, -101.709);
    expect(d).toBeGreaterThan(395);
    expect(d).toBeLessThan(410);
  });

  it('symmetric and zero at coincidence', () => {
    expect(haversineKm(35.333, -97.278, 35.333, -97.278)).toBeCloseTo(0, 6);
    expect(haversineKm(41.956, -71.137, 35.333, -97.278)).toBeCloseTo(
      haversineKm(35.333, -97.278, 41.956, -71.137),
      9,
    );
  });

  it('nearestNetSite picks the closest site and reports its distance', () => {
    // A point just north of Oklahoma City must snap to KTLX, ~in range.
    const hit = nearestNetSite(SITES, 35.6, -97.4);
    expect(hit?.site.id4).toBe('KTLX');
    expect(hit?.distanceKm).toBeLessThan(50);
    expect(nearestNetSite(SITES, 42.0, -71.2)?.site.id4).toBe('KBOX');
    expect(nearestNetSite([], 35, -97)).toBeNull();
  });
});

describe('network payload normalization (IEM sid → registry id4)', () => {
  it('resolves 3-letter sids, carries wfo/sname, drops unknown sites', () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { sid: 'TLX', sname: 'Oklahoma City', wfo: 'OUN' },
          geometry: { type: 'Point', coordinates: [-97.278, 35.333] },
        },
        {
          type: 'Feature',
          properties: { sid: 'ZZZ', sname: 'Not a radar' },
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        {
          type: 'Feature',
          properties: { sid: 'KBOX', sname: 'Boston', wfo: 'BOX' },
          geometry: { type: 'Point', coordinates: [-71.137, 41.956] },
        },
      ],
    };
    const sites = normalizeNetSites(fc);
    expect(sites.map((s) => s.id4).sort()).toEqual(['KBOX', 'KTLX']);
    expect(sites.find((s) => s.id4 === 'KTLX')?.wfo).toBe('OUN');
  });

  it('falls back to registry coordinates when feature geometry is malformed', () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { sid: 'TLX' }, geometry: null },
      ],
    };
    const sites = normalizeNetSites(fc);
    const reg = NEXRAD_SITES.find((s) => s.id4 === 'KTLX')!;
    expect(sites).toHaveLength(1);
    expect(sites[0].lon).toBeCloseTo(reg.lon, 6);
    expect(sites[0].lat).toBeCloseTo(reg.lat, 6);
  });

  it('non-FeatureCollection input yields an empty list', () => {
    expect(normalizeNetSites(null)).toEqual([]);
    expect(normalizeNetSites({ features: 'nope' })).toEqual([]);
  });
});
