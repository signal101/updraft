import { describe, expect, it } from 'vitest';
import { buildLiveUrl, parseLiveUrl, parseLiveDay } from './map-utils';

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

  it('parseLiveDay clamps to 1|2|3', () => {
    expect(parseLiveDay('1')).toBe(1);
    expect(parseLiveDay('2')).toBe(2);
    expect(parseLiveDay('3')).toBe(3);
    expect(parseLiveDay('4')).toBe(1);
    expect(parseLiveDay(null)).toBe(1);
    expect(parseLiveDay('x')).toBe(1);
  });
});
