import { describe, expect, it } from 'vitest';
import type { Feature, FeatureCollection } from 'geojson';
import { annotatePsTrends, trendGlyph, trendOf } from './ps-trends';

function storm(id: string, fields: Record<string, unknown>): Feature {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-97.5, 35.4] },
    properties: { ID: id, ...fields },
  };
}

function fc(features: Feature[]): FeatureCollection {
  return { type: 'FeatureCollection', features };
}

describe('trendOf / trendGlyph', () => {
  it('classifies up/down/flat around the ±2pt band', () => {
    expect(trendOf(2, false)).toBe('up');
    expect(trendOf(6, false)).toBe('up');
    expect(trendOf(-2, false)).toBe('down');
    expect(trendOf(-9.9, false)).toBe('down');
    expect(trendOf(1.9, false)).toBe('flat');
    expect(trendOf(-1.9, false)).toBe('flat');
    expect(trendOf(0, false)).toBe('flat');
    expect(trendOf(null, false)).toBe('flat'); // unparseable delta ≠ movement
    expect(trendOf(null, true)).toBe('new');
    expect(trendOf(25, true)).toBe('new'); // no previous scan → new, not "up"
  });

  it('maps trends to glyphs', () => {
    expect(trendGlyph('up')).toBe('▲');
    expect(trendGlyph('down')).toBe('▼');
    expect(trendGlyph('flat')).toBe('');
    expect(trendGlyph('new')).toBe('');
  });
});

describe('annotatePsTrends', () => {
  it('marks every storm new when there is no previous snapshot', () => {
    const out = annotatePsTrends(null, fc([storm('1', { ProbTor: '30' })]));
    const p = out.features[0].properties!;
    expect(p.__trend).toBe('new');
    expect(p.__trendGlyph).toBe('');
    expect(p.__dTor).toBeNull();
    expect(p.__pt).toBe(30);
    expect(typeof p.__color).toBe('string');
  });

  it('computes per-field deltas for a persisting storm (up)', () => {
    const prev = fc([
      storm('7', { ProbTor: '12', ProbSevere: '40', ProbWind: '20', ProbHail: '55' }),
    ]);
    const next = fc([
      storm('7', { ProbTor: '18', ProbSevere: '39', ProbWind: '33', ProbHail: '50' }),
    ]);
    const p = annotatePsTrends(prev, next).features[0].properties!;
    expect(p.__dTor).toBe(6);
    expect(p.__dSev).toBe(-1);
    expect(p.__dWind).toBe(13);
    expect(p.__dHail).toBe(-5);
    expect(p.__trend).toBe('up');
    expect(p.__trendGlyph).toBe('▲');
  });

  it('classifies down and flat trends from the ProbTor delta', () => {
    const prev = fc([storm('a', { ProbTor: '50' }), storm('b', { ProbTor: '41' })]);
    const next = fc([storm('a', { ProbTor: '40' }), storm('b', { ProbTor: '42' })]);
    const out = annotatePsTrends(prev, next);
    expect(out.features[0].properties!.__trend).toBe('down');
    expect(out.features[0].properties!.__trendGlyph).toBe('▼');
    expect(out.features[1].properties!.__trend).toBe('flat');
    expect(out.features[1].properties!.__trendGlyph).toBe('');
  });

  it('a vanished storm simply disappears; a new ID joins as new', () => {
    const prev = fc([storm('gone', { ProbTor: '80' }), storm('stay', { ProbTor: '10' })]);
    const next = fc([storm('stay', { ProbTor: '10' }), storm('born', { ProbTor: '65' })]);
    const out = annotatePsTrends(prev, next);
    expect(out.features).toHaveLength(2);
    expect(out.features.map((f) => f.properties!.ID)).toEqual(['stay', 'born']);
    expect(out.features[0].properties!.__trend).toBe('flat');
    expect(out.features[1].properties!.__trend).toBe('new');
  });

  it('treats "N/A" values as missing without crashing', () => {
    const prev = fc([storm('x', { ProbTor: 'N/A', ProbHail: '30' })]);
    const next = fc([storm('x', { ProbTor: '44', ProbHail: 'N/A' })]);
    const p = annotatePsTrends(prev, next).features[0].properties!;
    expect(p.__dTor).toBeNull();
    expect(p.__dHail).toBeNull();
    expect(p.__trend).toBe('flat'); // known storm, no usable delta
    expect(p.__pt).toBe(44);
  });

  it('joins by stringified ID (numeric IDs match string IDs)', () => {
    const prev = fc([storm('9', { ProbTor: '10' })]);
    const next: FeatureCollection = fc([
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-97.5, 35.4] },
        properties: { ID: 9, ProbTor: '20' },
      } as unknown as Feature,
    ]);
    const p = annotatePsTrends(prev, next).features[0].properties!;
    expect(p.__dTor).toBe(10);
    expect(p.__trend).toBe('up');
  });
});
