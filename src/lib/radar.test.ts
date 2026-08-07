import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RADAR,
  NATIONAL_PRODUCTS,
  SITE_PRODUCTS,
  filterSites,
  nationalTileUrl,
  nearestSite,
  parseRadar,
  radarProductMeta,
  serializeRadar,
  siteById,
  siteTileUrl,
} from './radar';
import { NEXRAD_SITES } from './nexrad-sites';

describe('nationalTileUrl', () => {
  it('builds the USCOMP mosaic URL with a frame stamp', () => {
    expect(nationalTileUrl('n0q', '202608031205')).toBe(
      'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-202608031205/{z}/{x}/{y}.png',
    );
  });
  it('requires a stamp for n0q', () => {
    expect(() => nationalTileUrl('n0q')).toThrow();
  });
  it('builds static latest URLs for eet and MRMS Q2 products', () => {
    expect(nationalTileUrl('eet')).toContain('/nexrad-eet/{z}/{x}/{y}.png');
    expect(nationalTileUrl('q2-n1p')).toContain('/q2-n1p/{z}/{x}/{y}.png');
    expect(nationalTileUrl('q2-hsr')).toContain('/q2-hsr/{z}/{x}/{y}.png');
    expect(nationalTileUrl('q2-p24h')).toContain('/q2-p24h/{z}/{x}/{y}.png');
  });
});

describe('siteTileUrl', () => {
  it('builds the ridge single-site URL with the -0 latest index', () => {
    expect(siteTileUrl('KOHX', 'N0U')).toBe(
      'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::KOHX-N0U-0/{z}/{x}/{y}.png',
    );
  });
  it('uppercases the site id', () => {
    expect(siteTileUrl('ktlx', 'N0Q')).toContain('ridge::KTLX-N0Q-0');
  });
});

describe('serializeRadar / parseRadar round-trip', () => {
  it('round-trips national sources', () => {
    for (const product of NATIONAL_PRODUCTS) {
      const src = { kind: 'national', product } as const;
      expect(parseRadar(serializeRadar(src))).toEqual(src);
    }
  });
  it('round-trips site sources', () => {
    for (const product of SITE_PRODUCTS) {
      const src = { kind: 'site', site: 'KOHX', product } as const;
      expect(parseRadar(serializeRadar(src))).toEqual(src);
    }
  });
  it('parses the documented examples', () => {
    expect(parseRadar('radar=national:n0q'.slice(6))).toEqual({ kind: 'national', product: 'n0q' });
    expect(parseRadar('site:KOHX:N0U')).toEqual({ kind: 'site', site: 'KOHX', product: 'N0U' });
    expect(parseRadar('site:TJUA:N0Q')).toEqual({ kind: 'site', site: 'TJUA', product: 'N0Q' });
  });
  it('rejects malformed values, unknown products, and unknown sites', () => {
    expect(parseRadar(null)).toBeNull();
    expect(parseRadar('')).toBeNull();
    expect(parseRadar('national')).toBeNull();
    expect(parseRadar('national:br')).toBeNull();
    expect(parseRadar('site:KOHX')).toBeNull();
    expect(parseRadar('site:KOHX:N0R')).toBeNull(); // N0R is not served (503)
    expect(parseRadar('site:XXXX:N0Q')).toBeNull(); // not a known site
    expect(parseRadar('site:kohx:n0u')).toEqual({ kind: 'site', site: 'KOHX', product: 'N0U' }); // case-insensitive
    expect(parseRadar('other:n0q')).toBeNull();
  });
});

describe('site registry', () => {
  it('contains only online 4-char WSR-88D ids', () => {
    expect(NEXRAD_SITES.length).toBeGreaterThan(140);
    for (const s of NEXRAD_SITES) {
      expect(s.id4).toMatch(/^[KPTH][A-Z0-9]{3}$/);
    }
  });
  it('resolves known sites by id', () => {
    expect(siteById('KOHX')?.state).toBe('TN');
    expect(siteById('pahg')?.name).toBe('Kenai');
    expect(siteById('TJUA')?.state).toBe('PR');
    expect(siteById('nope')).toBeUndefined();
  });
  it('finds the nearest site to a point (Nashville → KOHX)', () => {
    expect(nearestSite(36.16, -86.78)?.id4).toBe('KOHX');
    expect(nearestSite(35.47, -97.51)?.id4).toBe('KTLX');
  });
  it('filters sites by id, 3-char sid, name, and state', () => {
    expect(filterSites('kohx').map((s) => s.id4)).toEqual(['KOHX']);
    expect(filterSites('ohx').map((s) => s.id4)).toEqual(['KOHX']);
    expect(filterSites('nashville').map((s) => s.id4)).toEqual(['KOHX']);
    // 'OK' matches every Oklahoma site (plus any id/name hits like KOKX).
    const okIds = NEXRAD_SITES.filter((s) => s.state === 'OK').map((s) => s.id4);
    expect(filterSites('OK').map((s) => s.id4)).toEqual(expect.arrayContaining(okIds));
    expect(filterSites('').length).toBe(NEXRAD_SITES.length);
  });
});

describe('radarProductMeta', () => {
  it('labels MRMS Q2 products honestly', () => {
    expect(radarProductMeta({ kind: 'national', product: 'q2-n1p' }).sub).toContain('MRMS Q2');
    expect(radarProductMeta({ kind: 'national', product: 'q2-p24h' }).unit).toBe('in');
  });
  it('marks only USCOMP n0q as a loop product', () => {
    expect(radarProductMeta(DEFAULT_RADAR).loop).toBe(true);
    expect(radarProductMeta({ kind: 'national', product: 'eet' }).loop).toBe(false);
    expect(radarProductMeta({ kind: 'site', site: 'KOHX', product: 'N0U' }).unit).toBe('kt');
  });
});
