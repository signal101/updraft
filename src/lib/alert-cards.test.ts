// updraft — src/lib/alert-cards.test.ts
// v14 Wave 7: card mapper tests — WeatherFront-style field extraction (wind/hail
// source-tagged rows), expiry countdown input, card-stack ordering (warning above
// watch above MCD above outlook), SPS cards, and dedup for stacked hits.

import { describe, expect, it } from 'vitest';

import {
  alertCardsForHits,
  alertCardForHit,
  alertEventColor,
  formatLocalShort,
  nwsHazardFields,
  spsCard,
  type AlertCardModel,
} from './alert-cards';
import type { MapHit } from '@/components/live/LiveMap';

function warningHit(parameters: Record<string, unknown>, over: Record<string, unknown> = {}): MapHit {
  return {
    kind: 'warning',
    geometry: null,
    properties: {
      event: 'Severe Thunderstorm Warning',
      severity: 'Severe',
      headline: 'Severe Thunderstorm Warning for Okaloosa County FL',
      description: '* SEVERE THUNDERSTORM WARNING FOR...',
      instruction: 'Move to an interior room.',
      expires: '2026-08-06T20:00:00Z',
      senderName: 'NWS MOBILE AL',
      parameters,
      ...over,
    },
  };
}

describe('alertEventColor', () => {
  it('maps the events WeatherFront colors distinctly', () => {
    expect(alertEventColor('Tornado Warning')).toBe('#FF453A');
    expect(alertEventColor('Flash Flood Warning')).toBe('#30D158');
    expect(alertEventColor('Special Marine Warning')).toBe('#64D2FF');
    expect(alertEventColor('Severe Thunderstorm Warning')).toBe('#FFD60A');
  });
  it('falls back to amber for unknown events', () => {
    expect(alertEventColor('Mystery Warning')).toBe('#FFD60A');
  });
});

describe('formatLocalShort', () => {
  it('formats like WeatherFront ("Aug 6, 3:00 PM") in local time', () => {
    const d = new Date(2026, 7, 6, 15, 0, 0); // local 3:00 PM Aug 6 2026
    expect(formatLocalShort(d.getTime())).toBe('Aug 6, 3:00 PM');
  });
  it('pads minutes', () => {
    const d = new Date(2026, 7, 6, 9, 5, 0);
    expect(formatLocalShort(d.getTime())).toBe('Aug 6, 9:05 AM');
  });
});

describe('nwsHazardFields', () => {
  it('builds "Wind: 60 MPH - Radar indicated" from NWS parameters', () => {
    const fields = nwsHazardFields({
      maxWindGust: ['60 MPH'],
      windThreat: ['RADAR INDICATED'],
      maxHailSize: ['0.75'],
      hailThreat: ['RADAR INDICATED'],
    });
    expect(fields).toEqual([
      { label: 'Wind', value: '60 MPH - Radar indicated' },
      { label: 'Hail', value: '0.75" - Radar indicated' },
    ]);
  });
  it('includes a tornado row only when detection is present', () => {
    const fields = nwsHazardFields({ tornadoDetection: ['RADAR INDICATED'], maxWindGust: ['70 MPH'] });
    expect(fields.map((f) => f.label)).toEqual(['Tornado', 'Wind']);
    expect(fields[0].value).toBe('Radar indicated');
  });
  it('shows the damage threat tag for destructive storms', () => {
    const fields = nwsHazardFields({ thunderstormDamageThreat: ['DESTRUCTIVE'] });
    expect(fields).toEqual([{ label: 'Damage threat', value: 'Destructive' }]);
  });
  it('hides BASIC damage threat (noise)', () => {
    expect(nwsHazardFields({ thunderstormDamageThreat: ['BASIC'] })).toEqual([]);
  });
  it('handles scalar (non-array) parameter values', () => {
    const fields = nwsHazardFields({ maxWindGust: '60 MPH', windThreat: 'OBSERVED' });
    expect(fields).toEqual([{ label: 'Wind', value: '60 MPH - Observed' }]);
  });
});

describe('alertCardForHit — warning', () => {
  it('maps a severe thunderstorm warning to a WeatherFront-style card', () => {
    const card = alertCardForHit(
      warningHit({
        maxWindGust: ['60 MPH'],
        windThreat: ['RADAR INDICATED'],
        maxHailSize: ['0.75'],
        hailThreat: ['RADAR INDICATED'],
      }),
    );
    expect(card).not.toBeNull();
    const c = card as AlertCardModel;
    expect(c.kind).toBe('warning');
    expect(c.color).toBe('#FFD60A');
    expect(c.title).toBe('Severe Thunderstorm Warning');
    expect(c.subtitle).toBe('NWS MOBILE AL');
    expect(c.expiresAtMs).toBe(Date.parse('2026-08-06T20:00:00Z'));
    expect(c.fields).toEqual([
      { label: 'Wind', value: '60 MPH - Radar indicated' },
      { label: 'Hail', value: '0.75" - Radar indicated' },
    ]);
    // Full text viewer comes inline from the alert body — no fetch needed.
    expect(c.viewer).toMatchObject({ type: 'inline', title: 'Severe Thunderstorm Warning' });
    const v = c.viewer as Extract<NonNullable<AlertCardModel['viewer']>, { type: 'inline' }>;
    expect(v.text).toContain('SEVERE THUNDERSTORM WARNING FOR');
    expect(v.instruction).toBe('Move to an interior room.');
  });

  it('tornado warnings color red', () => {
    const card = alertCardForHit(warningHit({}, { event: 'Tornado Warning' }));
    expect(card?.color).toBe('#FF453A');
  });

  it('returns a card even when hazard parameters are absent', () => {
    const card = alertCardForHit(warningHit({}, { headline: undefined }));
    expect(card).not.toBeNull();
    expect(card?.fields).toEqual([]);
  });
});

describe('alertCardForHit — watch / mcd / outlook', () => {
  it('watch card carries SPC text + graphic viewer spec (ActiveWW.kmz property names)', () => {
    const card = alertCardForHit({
      kind: 'watch',
      geometry: null,
      properties: {
        event: 'Severe Thunderstorm Watch',
        wwnum: 538,
        expires: '2026-08-07T00:00:00Z',
        url: 'https://www.spc.noaa.gov/products/watch/ww0538.html',
      },
    });
    expect(card).not.toBeNull();
    expect(card?.title).toBe('Severe Thunderstorm Watch 538');
    expect(card?.color).toBe('#FF6961');
    expect(card?.expiresAtMs).toBe(Date.parse('2026-08-07T00:00:00Z'));
    expect(card?.viewer).toMatchObject({
      type: 'fetch',
      url: 'https://www.spc.noaa.gov/products/watch/ww0538.html',
      graphicUrl: 'https://www.spc.noaa.gov/products/watch/ww0538_overview.gif',
    });
  });

  it('mcd card carries md{NNNN} text + mcd{NNNN}.png graphic', () => {
    const card = alertCardForHit({
      kind: 'mcd',
      geometry: null,
      properties: { num: 1742, concerning: 'Severe potential... Watch unlikely', watch_confidence: 20, expire: '2026-08-06T22:00:00Z' },
    });
    expect(card?.title).toBe('Mesoscale Discussion 1742');
    expect(card?.fields).toEqual([
      { label: 'Concerning', value: 'Severe potential... Watch unlikely' },
      { label: 'Watch probability', value: '20%' },
    ]);
    expect(card?.viewer).toMatchObject({
      type: 'fetch',
      url: 'https://www.spc.noaa.gov/products/md/md1742.html',
      graphicUrl: 'https://www.spc.noaa.gov/products/md/mcd1742.png',
    });
  });

  it('outlook card labels by day and level with a fetch viewer for the real SPC text', () => {
    const card = alertCardForHit(
      { kind: 'outlook-cat', geometry: null, properties: { LABEL: 'ENH', LABEL2: 'Enhanced' } },
      1,
    );
    expect(card?.title).toBe('Day 1 Convective Outlook');
    expect(card?.subtitle).toBe('Enhanced (3/5)');
    expect(card?.viewer).toMatchObject({
      type: 'fetch',
      url: 'https://www.spc.noaa.gov/products/outlook/day1otlk.html',
    });
    // Graphic URL is resolved by product-text after fetching (Valid-line HHMM → PNG).
    const v = card?.viewer as Extract<NonNullable<AlertCardModel['viewer']>, { type: 'fetch' }>;
    expect(v.graphicUrl).toBeUndefined();
  });

  it('outlook day param switches the fetched product', () => {
    const d2 = alertCardForHit({ kind: 'outlook-cat', geometry: null, properties: { LABEL: 'SLGT' } }, 2);
    expect(d2?.title).toBe('Day 2 Convective Outlook');
    expect((d2?.viewer as { url: string }).url).toBe('https://www.spc.noaa.gov/products/outlook/day2otlk.html');
  });
});

describe('spsCard', () => {
  it('builds a card from an IEM SPS feature with hazards + text link', () => {
    const card = spsCard({
      wfo: 'MOB',
      max_wind_gust: '50 MPH',
      max_hail_size: '0.50',
      expire: '2026-08-06T21:30:00Z',
      href: 'https://mesonet.agron.iastate.edu/api/1/nwstext/202608062130-KMOB-ALZSPS-001',
    });
    expect(card.kind).toBe('sps');
    expect(card.color).toBe('#D8C89A');
    expect(card.title).toBe('Special Weather Statement');
    expect(card.subtitle).toBe('NWS MOB');
    expect(card.fields).toEqual([
      { label: 'Wind', value: '50 MPH' },
      { label: 'Hail', value: '0.50"' },
    ]);
    expect(card.viewer).toMatchObject({
      type: 'fetch',
      url: 'https://mesonet.agron.iastate.edu/api/1/nwstext/202608062130-KMOB-ALZSPS-001',
    });
  });
});

describe('alertCardsForHits — the stack', () => {
  it('orders warning above watch above mcd above outlook (WeatherFront stacking)', () => {
    const cards = alertCardsForHits([
      { kind: 'mcd', geometry: null, properties: { num: 1742 } },
      { kind: 'outlook-cat', geometry: null, properties: { LABEL: 'SLGT' } },
      { kind: 'warning', geometry: null, properties: { event: 'Tornado Warning', id: 'a' } },
      { kind: 'watch', geometry: null, properties: { event: 'Tornado Watch', wwnum: 538 } },
    ]);
    expect(cards.map((c) => c.kind)).toEqual(['warning', 'watch', 'mcd', 'outlook-cat']);
  });

  it('dedups identical cards (multi-polygon features of one product)', () => {
    const cards = alertCardsForHits([
      { kind: 'mcd', geometry: null, properties: { num: 1742 } },
      { kind: 'mcd', geometry: null, properties: { num: 1742 } },
      { kind: 'watch', geometry: null, properties: { event: 'Tornado Watch', wwnum: 538 } },
      { kind: 'watch', geometry: null, properties: { event: 'Tornado Watch', wwnum: 538 } },
    ]);
    expect(cards).toHaveLength(2);
  });

  it('keeps two different warnings as two cards', () => {
    const cards = alertCardsForHits([
      { kind: 'warning', geometry: null, properties: { event: 'Tornado Warning', id: 'a' } },
      { kind: 'warning', geometry: null, properties: { event: 'Severe Thunderstorm Warning', id: 'b' } },
    ]);
    expect(cards).toHaveLength(2);
    expect(cards[0].title).toBe('Tornado Warning');
    expect(cards[1].title).toBe('Severe Thunderstorm Warning');
  });

  it('skips hits with no card mapping instead of crashing', () => {
    const cards = alertCardsForHits([
      { kind: 'outlook-torn', geometry: null, properties: {} },
      { kind: 'warning', geometry: null, properties: { event: 'Tornado Warning', id: 'a' } },
    ]);
    expect(cards).toHaveLength(1);
  });
});
