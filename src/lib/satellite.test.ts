import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAT,
  GLM_PRODUCT_ID,
  SAT_BANDS,
  SAT_FRAME_COUNT,
  SAT_MAX_ZOOM,
  SAT_PRODUCTS,
  SAT_PRODUCT_IDS,
  glmTileUrl,
  parseSatTimes,
  satFrameTileUrl,
  satLatestTileUrl,
  satProductId,
  satTimesApiUrl,
} from './satellite';

describe('satellite product-ID builders', () => {
  it('builds composite product ids (geo-color default)', () => {
    expect(satProductId(DEFAULT_SAT)).toBe('G19-ABI-CONUS-geo-color');
    expect(satProductId({ sat: 'G19', sector: 'CONUS', product: 'true-color' })).toBe(
      'G19-ABI-CONUS-true-color',
    );
  });
  it('builds RGB product ids', () => {
    expect(satProductId({ sat: 'G19', sector: 'CONUS', product: 'ir-sandwich' })).toBe(
      'G19-ABI-CONUS-ir-sandwich',
    );
    expect(satProductId({ sat: 'G18', sector: 'CONUS', product: 'night-microphysics' })).toBe(
      'G18-ABI-CONUS-night-microphysics',
    );
  });
  it('builds band product ids per satellite + sector', () => {
    expect(satProductId({ sat: 'G18', sector: 'FD', product: 'BAND02' })).toBe('G18-ABI-FD-BAND02');
    expect(satProductId({ sat: 'G19', sector: 'MESO2', product: 'BAND13' })).toBe('G19-ABI-MESO2-BAND13');
  });
  it('latest tile URL follows /tiles/{PRODUCT_ID}/{z}/{x}/{y}.png', () => {
    expect(satLatestTileUrl('G19-ABI-CONUS-geo-color')).toBe(
      'https://realearth.ssec.wisc.edu/tiles/G19-ABI-CONUS-geo-color/{z}/{x}/{y}.png',
    );
  });
  it('timestamped tile URL splits YYYYMMDD / HHMMSS path segments', () => {
    expect(satFrameTileUrl('G19-ABI-CONUS-geo-color', '20260803233119')).toBe(
      'https://realearth.ssec.wisc.edu/tiles/G19-ABI-CONUS-geo-color/20260803/233119/{z}/{x}/{y}.png',
    );
  });
  it('times API URL encodes the product id', () => {
    expect(satTimesApiUrl('G19-ABI-CONUS-geo-color')).toBe(
      'https://realearth.ssec.wisc.edu/api/times?products=G19-ABI-CONUS-geo-color',
    );
  });
  it('registers every band 01–16 with human labels and caps zoom at 7', () => {
    expect(SAT_BANDS).toHaveLength(16);
    expect(SAT_PRODUCTS.BAND02.label).toContain('Red visible 0.64µm');
    expect(SAT_PRODUCTS.BAND07.label).toContain('Shortwave IR 3.9µm');
    expect(SAT_PRODUCTS.BAND13.label).toContain('Clean IR 10.3µm');
    expect(SAT_PRODUCT_IDS).toContain('geo-color');
    expect(SAT_MAX_ZOOM).toBe(7);
  });
});

describe('parseSatTimes (RealEarth /api/times body)', () => {
  const PID = 'G19-ABI-CONUS-geo-color';
  it('normalizes "YYYYMMDD.HHMMSS" entries to {stamp, label}', () => {
    const body = { [PID]: ['20260803.233119', '20260803.233619'] };
    expect(parseSatTimes(body, PID)).toEqual([
      { stamp: '20260803233119', label: '23:31 UTC' },
      { stamp: '20260803233619', label: '23:36 UTC' },
    ]);
  });
  it('returns the most recent `max` frames (oldest → newest)', () => {
    const stamps = Array.from({ length: 30 }, (_, i) => `20260803.${String(i).padStart(2, '0')}0000`);
    const frames = parseSatTimes({ [PID]: stamps }, PID, SAT_FRAME_COUNT);
    expect(frames).toHaveLength(SAT_FRAME_COUNT);
    expect(frames[0].stamp).toBe('20260803060000');
    expect(frames[frames.length - 1].stamp).toBe('20260803290000');
  });
  it('tolerates the bare [] the API returns for unknown products', () => {
    expect(parseSatTimes([], PID)).toEqual([]);
    expect(parseSatTimes({ other: ['20260803.000000'] }, PID)).toEqual([]);
    expect(parseSatTimes(null, PID)).toEqual([]);
    expect(parseSatTimes('junk', PID)).toEqual([]);
  });
  it('drops malformed entries instead of failing the whole list', () => {
    const body = { [PID]: ['20260803.233119', 'not-a-stamp', 42, '20260803.2336', ' 20260803.233619 '] };
    expect(parseSatTimes(body, PID)).toEqual([
      { stamp: '20260803233119', label: '23:31 UTC' },
      { stamp: '20260803233619', label: '23:36 UTC' },
    ]);
  });
});

describe('GLM lightning overlay URL', () => {
  it('uses the GOESEastGLMFEDRadC product', () => {
    expect(GLM_PRODUCT_ID).toBe('GOESEastGLMFEDRadC');
  });
  it('builds a latest-tile template under /tiles', () => {
    expect(glmTileUrl()).toBe(
      'https://realearth.ssec.wisc.edu/tiles/GOESEastGLMFEDRadC/{z}/{x}/{y}.png',
    );
  });
});
