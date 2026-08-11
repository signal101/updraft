import { describe, expect, it } from 'vitest';
import { OBS_PRODUCTS, parseObsProduct } from './radar';
import { LIVE_MODES, SPC_CAT_COLORS, SPC_PROB_COLORS, modeVisibility, parseLiveMode, spcProbColor } from './map-utils';
import {
  LOOP_SPANS,
  LOOP_SPAN_IDS,
  buildLiveUrl,
  computeRadarFrames,
  lsrColor,
  lsrKind,
  parseBasemap,
  parseLiveUrl,
  parseLiveDay,
  parseLoopSpan,
  parseObsSndLink,
  serializeObsSndLink,
} from './map-utils';

const VIEW = { lng: -97.512, lat: 35.467, zoom: 6.25 };

describe('buildLiveUrl / parseLiveUrl deep links (spec B9/B3)', () => {
  it('round-trips view + layers + storm + radar stamp + day', () => {
    const url = buildLiveUrl(VIEW, ['radar', 'warn', 'ps'], {
      storm: 'A1234',
      t: '202608031455',
      day: 2,
    });
    const parsed = parseLiveUrl(url.slice('/live'.length));
    expect(parsed).not.toBeNull();
    expect(parsed!.lat).toBeCloseTo(35.467, 3);
    expect(parsed!.lng).toBeCloseTo(-97.512, 3);
    expect(parsed!.zoom).toBeCloseTo(6.25, 2);
    expect(parsed!.layers).toEqual(['radar', 'warn', 'ps']);
    expect(parsed!.storm).toBe('A1234');
    expect(parsed!.t).toBe('202608031455');
    expect(parsed!.day).toBe(2);
  });

  it('omits day=1 (default) and empty storm/t from the URL', () => {
    const url = buildLiveUrl(VIEW, ['radar'], { day: 1, storm: null, t: null });
    const params = new URLSearchParams(url.slice('/live?'.length));
    expect(params.has('day')).toBe(false);
    expect(params.has('storm')).toBe(false);
    expect(params.has('t')).toBe(false);
    const parsed = parseLiveUrl(url.slice('/live'.length));
    expect(parsed!.day).toBe(1);
    expect(parsed!.storm).toBeNull();
    expect(parsed!.t).toBeNull();
  });

  it('rejects malformed radar stamps and out-of-range days', () => {
    const bad = parseLiveUrl('?lat=35&lon=-97&t=not-a-stamp&day=9');
    expect(bad!.t).toBeNull();
    expect(bad!.day).toBe(1);
    const day3 = parseLiveUrl('?lat=35&lon=-97&day=3');
    expect(day3!.day).toBe(3);
  });

  it('returns null without a view (lat/lon required)', () => {
    expect(parseLiveUrl('?storm=A1&t=202608031455')).toBeNull();
  });

  it('round-trips the observed-RAOB sounding deep link (?snd=obs:…)', () => {
    const url = buildLiveUrl(VIEW, ['radar'], {
      mode: 'soundings',
      snd: serializeObsSndLink('KOUN', '2026-08-07T00:00:00Z'),
      sndview: '1',
    });
    const parsed = parseLiveUrl(url.slice('/live'.length));
    expect(parsed!.mode).toBe('soundings');
    expect(parsed!.snd).toBe('obs:KOUN@2026-08-07T00:00:00Z');
    const link = parseObsSndLink(parsed!.snd);
    expect(link).toEqual({ station: 'KOUN', valid: '2026-08-07T00:00:00Z' });
  });

  it('legacy ?snd=model:… links parse to null (graceful no-op)', () => {
    expect(parseObsSndLink('model:hrrr@35.2,-97.45')).toBeNull();
    const parsed = parseLiveUrl('?lat=35&lon=-97&mode=soundings&snd=model:hrrr@35.2,-97.45');
    expect(parsed!.snd).toBeNull();
  });

  it('parseObsSndLink validates station + exact 00/12Z cycles', () => {
    expect(parseObsSndLink('obs:KOUN')).toEqual({ station: 'KOUN', valid: null });
    expect(parseObsSndLink('obs:KOUN@2026-08-07T12:00:00Z')).toEqual({ station: 'KOUN', valid: '2026-08-07T12:00:00Z' });
    // Not a 00/12Z cycle → no profile can exist → reject.
    expect(parseObsSndLink('obs:KOUN@2026-08-07T06:00:00Z')).toBeNull();
    expect(parseObsSndLink('obs:KOUN@2026-08-07T00:30:00Z')).toBeNull();
    expect(parseObsSndLink('obs:KOUN@not-a-date')).toBeNull();
    expect(parseObsSndLink('obs:KOU')).toBeNull();
    expect(parseObsSndLink('')).toBeNull();
    expect(parseObsSndLink(null)).toBeNull();
  });

  it('parseLiveDay clamps to 1|2|3', () => {
    expect(parseLiveDay('1')).toBe(1);
    expect(parseLiveDay('2')).toBe(2);
    expect(parseLiveDay('3')).toBe(3);
    expect(parseLiveDay('4')).toBe(1);
    expect(parseLiveDay(null)).toBe(1);
    expect(parseLiveDay('x')).toBe(1);
  });

  it('round-trips span + basemap deep links, omitting defaults', () => {
    const url = buildLiveUrl(VIEW, ['radar'], { span: '3h', basemap: 'satellite' });
    expect(url).toContain('span=3h');
    expect(url).toContain('basemap=satellite');
    const parsed = parseLiveUrl(url.slice('/live'.length));
    expect(parsed!.span).toBe('3h');
    expect(parsed!.basemap).toBe('satellite');
    const def = buildLiveUrl(VIEW, ['radar'], { span: '1h', basemap: 'dark' });
    expect(def).not.toContain('span=');
    expect(def).not.toContain('basemap=');
    const parsedDef = parseLiveUrl(def.slice('/live'.length));
    expect(parsedDef!.span).toBe('1h');
    expect(parsedDef!.basemap).toBe('dark');
  });

  it('rejects invalid span/basemap values to defaults', () => {
    const parsed = parseLiveUrl('?lat=35&lon=-97&span=99h&basemap=purple');
    expect(parsed!.span).toBe('1h');
    expect(parsed!.basemap).toBe('dark');
    expect(parseLoopSpan('6h')).toBe('6h');
    expect(parseLoopSpan(null)).toBe('1h');
    expect(parseBasemap('satellite')).toBe('satellite');
    expect(parseBasemap(undefined)).toBe('dark');
  });
});

describe('national loop spans (1h/3h/6h)', () => {
  // 18:47:30 UTC — deliberately off-boundary to prove the snap math.
  const NOW = Date.UTC(2026, 7, 3, 18, 47, 30);

  it('1h = 12 frames @5-min stride, 3h = 18 @10-min, 6h = 24 @15-min', () => {
    expect(LOOP_SPANS['1h']).toMatchObject({ count: 12, strideMin: 5 });
    expect(LOOP_SPANS['3h']).toMatchObject({ count: 18, strideMin: 10 });
    expect(LOOP_SPANS['6h']).toMatchObject({ count: 24, strideMin: 15 });
    const f1 = computeRadarFrames(LOOP_SPANS['1h'].count, LOOP_SPANS['1h'].strideMin, NOW);
    const f3 = computeRadarFrames(LOOP_SPANS['3h'].count, LOOP_SPANS['3h'].strideMin, NOW);
    const f6 = computeRadarFrames(LOOP_SPANS['6h'].count, LOOP_SPANS['6h'].strideMin, NOW);
    expect(f1).toHaveLength(12);
    expect(f3).toHaveLength(18);
    expect(f6).toHaveLength(24);
    expect(f3[1].date.getTime() - f3[0].date.getTime()).toBe(10 * 60_000);
    expect(f6[1].date.getTime() - f6[0].date.getTime()).toBe(15 * 60_000);
  });

  it('every span snaps stamps to 5-min UTC boundaries, oldest → newest', () => {
    for (const span of LOOP_SPAN_IDS) {
      const spec = LOOP_SPANS[span];
      const frames = computeRadarFrames(spec.count, spec.strideMin, NOW);
      for (let i = 0; i < frames.length; i++) {
        expect(frames[i].date.getUTCMinutes() % 5, `${span} frame ${i} snap`).toBe(0);
        expect(frames[i].date.getUTCSeconds()).toBe(0);
        if (i > 0) expect(frames[i].date.getTime()).toBeGreaterThan(frames[i - 1].date.getTime());
      }
    }
  });

  it('never requests a future tile: newest frame is one full stride behind now', () => {
    for (const span of LOOP_SPAN_IDS) {
      const spec = LOOP_SPANS[span];
      const frames = computeRadarFrames(spec.count, spec.strideMin, NOW);
      const newest = frames[frames.length - 1].date.getTime();
      expect(newest, span).toBeLessThanOrEqual(NOW - spec.strideMin * 60_000);
    }
  });

  it('stays TWO 5-min steps behind now — the IEM build-lag guard (v14 Wave 4B)', () => {
    // The mosaic for valid time T is not fetchable until ~T+4…8 min; a
    // floor−1 "latest" requested unbuilt frames → recurring 502 holes at
    // the loop's leading edge. 18:47:30 → floor 18:45 → newest 18:35.
    const frames = computeRadarFrames(LOOP_SPANS['1h'].count, LOOP_SPANS['1h'].strideMin, NOW);
    const newest = frames[frames.length - 1].date;
    expect(newest.getTime()).toBe(Date.UTC(2026, 7, 3, 18, 35, 0));
  });

  it('3h spans ~3 h (17 strides × 10 min) and 6h spans ~6 h (23 × 15 min)', () => {
    const f3 = computeRadarFrames(LOOP_SPANS['3h'].count, LOOP_SPANS['3h'].strideMin, NOW);
    const f6 = computeRadarFrames(LOOP_SPANS['6h'].count, LOOP_SPANS['6h'].strideMin, NOW);
    const cover = (f: typeof f3) => (f[f.length - 1].date.getTime() - f[0].date.getTime()) / 60_000;
    expect(cover(f3)).toBe(170);
    expect(cover(f6)).toBe(345);
  });
});

describe('LSR report type → color mapping', () => {
  it('maps the IEM type letters to the threat palette', () => {
    expect(lsrColor('T')).toBe('#E5484D'); // tornado
    expect(lsrColor('G')).toBe('#38BDF8'); // wind
    expect(lsrColor('H')).toBe('#4ADE80'); // hail
    expect(lsrColor('F')).toBe('#7FC98F'); // flood
    expect(lsrColor('R')).toBe('#7FC98F'); // rain
    expect(lsrColor('M')).toBe('#A78BFA'); // other
    expect(lsrColor('D')).toBe('#A78BFA');
    expect(lsrColor('E')).toBe('#A78BFA');
  });
  it('is case-insensitive and tolerant of junk', () => {
    expect(lsrKind('t')).toBe('tornado');
    expect(lsrKind(' g ')).toBe('wind');
    expect(lsrKind('')).toBe('other');
    expect(lsrKind(undefined)).toBe('other');
    expect(lsrKind(7)).toBe('other');
  });
});

describe('Live mode deep links (v11 Wave 1B)', () => {
  it('round-trips every mode through buildLiveUrl → parseLiveUrl', () => {
    for (const mode of LIVE_MODES) {
      const url = buildLiveUrl({ lng: -95, lat: 38, zoom: 5 }, [], { mode });
      const parsed = parseLiveUrl(url.slice('/live'.length));
      expect(parsed?.mode).toBe(mode);
    }
  });
  it('omits the mode param for the radar default', () => {
    const url = buildLiveUrl({ lng: -95, lat: 38, zoom: 5 }, [], { mode: 'radar' });
    expect(url).not.toContain('mode=');
    expect(parseLiveUrl(url.slice('/live'.length))?.mode).toBe('radar');
  });
  it('serializes the five non-default modes explicitly', () => {
    for (const mode of ['models', 'satellite', 'obs', 'soundings', 'nadocast'] as const) {
      const url = buildLiveUrl({ lng: -95, lat: 38, zoom: 5 }, [], { mode });
      expect(url).toContain(`mode=${mode}`);
    }
  });
  it('parses &mode=nadocast (NADOCAST is a top-level mode)', () => {
    expect(parseLiveUrl('?lat=38&lon=-95&z=5&mode=nadocast')?.mode).toBe('nadocast');
    expect(parseLiveMode('nadocast')).toBe('nadocast');
    expect(parseLiveMode('NADOCAST')).toBe('radar'); // strict lowercase, junk → radar
  });
  it('parseLiveMode round-trips every LIVE_MODES entry (identity + URL)', () => {
    for (const mode of LIVE_MODES) {
      expect(parseLiveMode(mode)).toBe(mode);
      const url = buildLiveUrl({ lng: -95, lat: 38, zoom: 5 }, [], { mode });
      expect(parseLiveMode(new URLSearchParams(url.split('?')[1]).get('mode'))).toBe(mode);
    }
  });
  it('legacy &tab=model links land on MODELS mode', () => {
    expect(parseLiveUrl('?lat=38&lon=-95&z=5&tab=model')?.mode).toBe('models');
  });
  it('explicit &mode= wins over a legacy &tab= param', () => {
    expect(parseLiveUrl('?lat=38&lon=-95&z=5&tab=model&mode=obs')?.mode).toBe('obs');
  });
  it('unknown/absent mode params fall back to radar', () => {
    expect(parseLiveUrl('?lat=38&lon=-95&z=5&mode=bogus')?.mode).toBe('radar');
    expect(parseLiveUrl('?lat=38&lon=-95&z=5')?.mode).toBe('radar');
  });
});

describe('modeVisibility — mode → layer-family mapping', () => {
  it('RADAR shows the radar stack + site dots only', () => {
    const v = modeVisibility('radar');
    expect(v.radar).toBe(true);
    expect(v.siteDots).toBe(true);
    expect(v.model).toBe(false);
    expect(v.satellite).toBe(false);
    expect(v.obs).toBe(false);
    expect(v.soundings).toBe(false);
    expect(v.lsr).toBe(false);
  });
  it('MODELS shows the model frames only; OBS shows MRMS + LSR', () => {
    const m = modeVisibility('models');
    expect(m.model).toBe(true);
    expect(m.radar).toBe(false);
    const o = modeVisibility('obs');
    expect(o.obs).toBe(true);
    expect(o.lsr).toBe(true);
    expect(o.radar).toBe(false);
    expect(o.siteDots).toBe(false);
  });
  it('SATELLITE and SOUNDINGS own their families exclusively', () => {
    const s = modeVisibility('satellite');
    expect(s.satellite).toBe(true);
    expect(s.lsr).toBe(false);
    expect(s.obs).toBe(false);
    const so = modeVisibility('soundings');
    expect(so.soundings).toBe(true);
    expect(so.radar).toBe(false);
    expect(so.model).toBe(false);
    expect(so.satellite).toBe(false);
  });
  it('NADOCAST owns no map family — its plots render in the full-screen viewer, not on the map', () => {
    const v = modeVisibility('nadocast');
    expect(Object.values(v).every((on) => on === false)).toBe(true);
  });
  it('every mode shows exactly one primary raster family', () => {
    for (const mode of LIVE_MODES) {
      const v = modeVisibility(mode);
      expect([v.radar, v.model, v.satellite, v.obs].filter(Boolean)).toHaveLength(
        mode === 'soundings' || mode === 'nadocast' ? 0 : 1,
      );
    }
  });
});

describe('OBS-mode product deep links', () => {
  it('round-trips obs= (omitted at the q2-n1p default)', () => {
    const url = buildLiveUrl({ lng: -95, lat: 38, zoom: 5 }, [], { mode: 'obs', obs: 'q2-hsr' });
    expect(url).toContain('obs=q2-hsr');
    expect(parseLiveUrl(url.slice('/live'.length))?.mode).toBe('obs');
    expect(parseObsProduct(new URLSearchParams(url.split('?')[1]).get('obs'))).toBe('q2-hsr');
    const def = buildLiveUrl({ lng: -95, lat: 38, zoom: 5 }, [], { mode: 'obs', obs: 'q2-n1p' });
    expect(def).not.toContain('obs=');
  });
  it('parseObsProduct validates the OBS_PRODUCTS registry', () => {
    for (const p of OBS_PRODUCTS) expect(parseObsProduct(p)).toBe(p);
    expect(parseObsProduct('n0q')).toBeNull();
    expect(parseObsProduct('bogus')).toBeNull();
    expect(parseObsProduct(null)).toBeNull();
  });
});

// --------------------------------------------------------- SPC color tables
// Exact hues sampled from NOAA's official legend service
// (mapservices.weather.noaa.gov SPC_wx_outlks MapServer/legend) — the tables
// must never drift from the source values.

describe('SPC color tables (official legend values)', () => {
  it('categorical ramp matches the SPC Day-1 legend exactly', () => {
    expect(SPC_CAT_COLORS).toEqual({
      TSTM: '#C1E9C1',
      MRGL: '#66A366',
      SLGT: '#FFE066',
      ENH: '#FFA366',
      MDT: '#E06666',
      HIGH: '#EE99EE',
    });
  });

  it('tornado probabilistic ramp matches the SPC legend exactly', () => {
    expect(SPC_PROB_COLORS.torn).toEqual({
      2: '#79BA7A',
      5: '#BD998A',
      10: '#FFE481',
      15: '#FF8080',
      30: '#FF80FF',
      45: '#C896F7',
      60: '#104E8B',
    });
  });

  it('hail and wind probabilistic ramps match the SPC legend exactly', () => {
    expect(SPC_PROB_COLORS.hail).toEqual({
      5: '#C5A392',
      15: '#FFEB7F',
      30: '#FF7F7F',
      45: '#FF7FFF',
      60: '#C895F6',
    });
    expect(SPC_PROB_COLORS.wind).toEqual({
      5: '#C5A392',
      15: '#FFEB7F',
      30: '#FF7F7F',
      45: '#FF7FFF',
      60: '#C895F6',
      75: '#5C85D6',
      90: '#1AFFFF',
    });
  });

  it('spcProbColor resolves DN values and rejects unknowns', () => {
    expect(spcProbColor('torn', 2)).toBe('#79BA7A');
    expect(spcProbColor('torn', 60)).toBe('#104E8B');
    expect(spcProbColor('hail', 15)).toBe('#FFEB7F');
    expect(spcProbColor('wind', 90)).toBe('#1AFFFF');
    expect(spcProbColor('torn', 7)).toBeNull();
    expect(spcProbColor('hail', 2)).toBeNull();
    expect(spcProbColor('wind', null)).toBeNull();
    expect(spcProbColor('wind', Number.NaN)).toBeNull();
  });
});
