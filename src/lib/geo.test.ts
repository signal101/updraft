import { describe, expect, it } from 'vitest';
import { pointInGeometry, pointInPolygon, pointInRing } from './geo';

// Simple unit square: (0,0) → (10,0) → (10,10) → (0,10)
const SQUARE = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
  ],
};

// Square with a hole: hole is (4,4) → (6,4) → (6,6) → (4,6)
const SQUARE_WITH_HOLE = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
    [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
      [4, 4],
    ],
  ],
};

const MULTI = {
  type: 'MultiPolygon',
  coordinates: [
    [
      [
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
        [0, 0],
      ],
    ],
    [
      [
        [5, 5],
        [7, 5],
        [7, 7],
        [5, 7],
        [5, 5],
      ],
    ],
  ],
};

describe('pointInRing', () => {
  it('detects inside/outside/boundary', () => {
    const ring = SQUARE.coordinates[0] as [number, number][];
    expect(pointInRing(5, 5, ring)).toBe(true);
    expect(pointInRing(15, 5, ring)).toBe(false);
    expect(pointInRing(0, 5, ring)).toBe(true); // on the boundary
  });
});

describe('pointInPolygon', () => {
  it('handles holes', () => {
    const rings = SQUARE_WITH_HOLE.coordinates as [number, number][][];
    expect(pointInPolygon(2, 2, rings)).toBe(true); // inside outer, outside hole
    expect(pointInPolygon(5, 5, rings)).toBe(false); // inside the hole
    expect(pointInPolygon(20, 20, rings)).toBe(false);
  });
});

describe('pointInGeometry', () => {
  it('inside a simple polygon', () => {
    expect(pointInGeometry(5, 5, SQUARE)).toBe(true);
  });

  it('outside a simple polygon', () => {
    expect(pointInGeometry(-1, 5, SQUARE)).toBe(false);
    expect(pointInGeometry(5, 11, SQUARE)).toBe(false);
  });

  it('inside a hole → false', () => {
    expect(pointInGeometry(5, 5, SQUARE_WITH_HOLE)).toBe(false);
    expect(pointInGeometry(2, 8, SQUARE_WITH_HOLE)).toBe(true);
  });

  it('MultiPolygon: inside any member polygon', () => {
    expect(pointInGeometry(1, 1, MULTI)).toBe(true);
    expect(pointInGeometry(6, 6, MULTI)).toBe(true);
    expect(pointInGeometry(3, 3, MULTI)).toBe(false);
  });

  it('degenerate input returns false', () => {
    expect(pointInGeometry(5, 5, null)).toBe(false);
    expect(pointInGeometry(5, 5, undefined)).toBe(false);
    expect(pointInGeometry(5, 5, {})).toBe(false);
    expect(pointInGeometry(5, 5, { type: 'Polygon' })).toBe(false);
    expect(pointInGeometry(5, 5, { type: 'Polygon', coordinates: [] })).toBe(false);
    expect(pointInGeometry(5, 5, { type: 'Polygon', coordinates: [[['a', 'b']]] })).toBe(false);
    expect(pointInGeometry(5, 5, { type: 'MultiPolygon', coordinates: 'nope' })).toBe(false);
    expect(pointInGeometry(5, 5, { type: 'Point', coordinates: [5, 5] })).toBe(false);
    expect(pointInGeometry(NaN, 5, SQUARE)).toBe(false);
    expect(pointInGeometry(5, Infinity, SQUARE)).toBe(false);
  });

  it('works on real-world SPC-style coordinates (lon, lat)', () => {
    // Roughly Oklahoma-ish box
    const ok = {
      type: 'Polygon',
      coordinates: [
        [
          [-103, 33.5],
          [-94.5, 33.5],
          [-94.5, 37],
          [-103, 37],
          [-103, 33.5],
        ],
      ],
    };
    expect(pointInGeometry(-97.5, 35.5, ok)).toBe(true); // OKC
    expect(pointInGeometry(-74, 40.7, ok)).toBe(false); // NYC
  });
});
