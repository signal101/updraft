import { describe, expect, it } from 'vitest';
import { computeTilesForBounds, fillTileTemplate, latToTileY, lonToTileX, tilesForBounds } from './tile-prefetch';

describe('slippy tile math', () => {
  it('maps known lon/lat to known z/x/y', () => {
    // Null island at z1 → tile (1,1) of a 2×2 world.
    expect(lonToTileX(0, 1)).toBe(1);
    expect(latToTileY(0, 1)).toBe(1);
    // CONUS center at z4 → x 3..4, y 6.
    expect(lonToTileX(-98.5, 4)).toBe(3);
    expect(latToTileY(39.8, 4)).toBe(6);
  });

  it('clamps polar latitudes to the mercator limit', () => {
    expect(latToTileY(89, 4)).toBe(0);
    expect(latToTileY(-89, 4)).toBe(15);
  });
});

describe('computeTilesForBounds', () => {
  const TPL = 'https://example.test/tiles/{z}/{x}/{y}.png';

  it('covers a small bounds with exactly one substituted URL', () => {
    const urls = computeTilesForBounds([-98.6, 39.7, -98.4, 39.9], 4, TPL);
    expect(urls).toEqual(['https://example.test/tiles/4/3/6.png']);
  });

  it('covers the CONUS view with a full x/y grid', () => {
    // The default /live CONUS view at z4 spans several tiles.
    const urls = computeTilesForBounds([-125, 25, -66, 49], 4, TPL);
    expect(urls.length).toBe(tilesForBounds([-125, 25, -66, 49], 4).length);
    expect(urls.length).toBe(8);
    for (const u of urls) expect(u).toMatch(/^https:\/\/example\.test\/tiles\/4\/\d+\/\d+\.png$/);
  });

  it('enforces the cap, keeping center-most tiles', () => {
    const urls = computeTilesForBounds([-125, 25, -66, 49], 7, TPL, 10);
    expect(urls.length).toBe(10);
    // Center tile of the bounds must survive the cap.
    expect(urls).toContain(fillTileTemplate(TPL, { z: 7, x: lonToTileX(-95.5, 7), y: latToTileY(37, 7) }));
  });

  it('rounds fractional zooms to the integer tile grid', () => {
    const urls = computeTilesForBounds([-98.6, 39.7, -98.4, 39.9], 4.4, TPL);
    expect(urls[0]).toBe('https://example.test/tiles/4/3/6.png');
  });
});
