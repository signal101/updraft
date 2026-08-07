// ProbSevere trend tracking (live.md / spec B4) — join successive ProbSevere
// snapshots by storm object ID and annotate each feature with per-field deltas
// (percentage points) and a coarse trend for the map glyph + popover readout.
// Pure functions over GeoJSON so the delta join is unit-testable.

import type { Feature, FeatureCollection } from 'geojson';
import { parseProb, probColor, probTorOf } from './map-utils';

export type PsTrend = 'up' | 'down' | 'flat' | 'new';

/** |delta| below this (percentage points) reads as 'flat'. */
export const TREND_FLAT_EPS = 2;

/** Prob fields tracked scan-to-scan: [property, delta annotation key]. */
export const TREND_FIELDS = [
  ['ProbTor', '__dTor'],
  ['ProbSevere', '__dSev'],
  ['ProbWind', '__dWind'],
  ['ProbHail', '__dHail'],
] as const;

export function trendOf(delta: number | null, isNew: boolean): PsTrend {
  if (isNew) return 'new';
  if (delta == null) return 'flat';
  if (delta >= TREND_FLAT_EPS) return 'up';
  if (delta <= -TREND_FLAT_EPS) return 'down';
  return 'flat';
}

export function trendGlyph(trend: PsTrend): string {
  return trend === 'up' ? '▲' : trend === 'down' ? '▼' : '';
}

function featureId(f: Feature): string | null {
  const id = f.properties?.ID;
  return id == null || id === '' ? null : String(id);
}

/**
 * Annotate the next snapshot with deltas against the previous one.
 * Every feature gets `__pt`/`__color` (moved here from useLiveData), per-field
 * `__d*` deltas (percentage points, null when either side is unparseable),
 * `__trend` ('up'|'down'|'flat'|'new') driven by the ProbTor delta, and a
 * `__trendGlyph` for the map symbol layer. `prev === null` → all storms 'new'.
 */
export function annotatePsTrends(
  prev: FeatureCollection | null,
  next: FeatureCollection,
): FeatureCollection {
  const prevById = new Map<string, Record<string, unknown>>();
  for (const f of prev?.features ?? []) {
    const id = featureId(f);
    if (id != null && f.properties) prevById.set(id, f.properties as Record<string, unknown>);
  }

  return {
    type: 'FeatureCollection',
    features: next.features.map((f) => {
      const props = { ...(f.properties ?? {}) } as Record<string, unknown>;
      const pt = probTorOf(props);
      props.__pt = pt;
      props.__color = probColor(pt);

      const id = featureId(f);
      const before = id != null ? prevById.get(id) : undefined;
      let dTor: number | null = null;
      for (const [field, key] of TREND_FIELDS) {
        const cur = parseProb(props[field]);
        const old = before ? parseProb(before[field]) : null;
        const delta = cur != null && old != null ? Math.round((cur - old) * 10) / 10 : null;
        props[key] = delta;
        if (field === 'ProbTor') dTor = delta;
      }
      const trend = trendOf(dTor, before == null);
      props.__trend = trend;
      props.__trendGlyph = trendGlyph(trend);
      return { ...f, properties: props };
    }),
  };
}
