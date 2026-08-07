import { describe, expect, it } from 'vitest';
import {
  EXPLAIN_HOOKS,
  getExplainHook,
  isMapProductHook,
  matchAlertEvent,
  alertEventFromContextLabel,
  titleCaseEvent,
  resolveAlertHook,
  MAP_PRODUCT_PREFIXES,
} from './teaching-hooks';

// v10.4 — event-matching regression tests. A Flash Flood Warning alert must
// render Flash Flood Warning copy; unknown events must get a generic hook
// built from their own fields; no cross-event leakage, ever.

const CURATED_WARNING_EVENTS = [
  'Tornado Warning',
  'Severe Thunderstorm Warning',
  'Flash Flood Warning',
  'Special Marine Warning',
  'Flood Warning',
  'Winter Storm Warning',
  'High Wind Warning',
  'Excessive Heat Warning',
  'Red Flag Warning',
  'Dense Fog Advisory',
  'Wind Advisory',
];

const CURATED_WATCH_EVENTS = ['Tornado Watch', 'Severe Thunderstorm Watch'];

describe('curated alert registry', () => {
  it.each([...CURATED_WARNING_EVENTS, ...CURATED_WATCH_EVENTS])('has a hook for "%s"', (event) => {
    const hook = getExplainHook(`alert.${event}`);
    expect(hook, `missing registry entry for alert.${event}`).toBeDefined();
    expect(hook?.matchLabel).toBe(event);
  });

  it('every alert hook derives its copy from its own event (no shared bodies)', () => {
    const alertHooks = EXPLAIN_HOOKS.filter((h) => h.id.startsWith('alert.'));
    const technicalBodies = new Set(alertHooks.map((h) => h.depths.technical));
    // No two alert hooks may share an identical technical body.
    expect(technicalBodies.size).toBe(alertHooks.length);
  });
});

describe('matchAlertEvent', () => {
  it('matches case-insensitively and returns the canonical name', () => {
    expect(matchAlertEvent('FLASH FLOOD WARNING')).toBe('Flash Flood Warning');
    expect(matchAlertEvent('  tornado warning ')).toBe('Tornado Warning');
  });

  it('returns null for unknown events', () => {
    expect(matchAlertEvent('Dust Storm Warning')).toBeNull();
    expect(matchAlertEvent('')).toBeNull();
  });
});

describe('alertEventFromContextLabel', () => {
  it('extracts the event from "EVENT · SENDER" labels', () => {
    expect(alertEventFromContextLabel('FLASH FLOOD WARNING · NWS Tulsa')).toBe('Flash Flood Warning');
    expect(alertEventFromContextLabel('TORNADO WARNING · NWS Norman')).toBe('Tornado Warning');
    expect(alertEventFromContextLabel('SEVERE THUNDERSTORM WATCH · WW 202')).toBe('Severe Thunderstorm Watch');
  });

  it('title-cases unknown events instead of dropping them', () => {
    expect(alertEventFromContextLabel('DUST STORM WARNING · NWS Phoenix')).toBe('Dust Storm Warning');
  });

  it('returns null when there is no usable label', () => {
    expect(alertEventFromContextLabel(undefined)).toBeNull();
    expect(alertEventFromContextLabel('')).toBeNull();
  });
});

describe('titleCaseEvent', () => {
  it('converts all-caps event strings', () => {
    expect(titleCaseEvent('FLASH FLOOD WARNING')).toBe('Flash Flood Warning');
    expect(titleCaseEvent('HURRICANE-FORCE WIND WARNING')).toBe('Hurricane-Force Wind Warning');
  });

  it('leaves mixed-case input alone', () => {
    expect(titleCaseEvent('Flash Flood Warning')).toBe('Flash Flood Warning');
  });
});

describe('resolveAlertHook', () => {
  it('resolves a Flash Flood Warning to the FFW hook — never SVR (event-mismatch regression)', () => {
    const hook = resolveAlertHook('Flash Flood Warning');
    expect(hook.id).toBe('alert.Flash Flood Warning');
    expect(hook.matchLabel).toBe('Flash Flood Warning');
    expect(hook.depths.technical).toContain('Flash Flood Warning');
    expect(hook.depths.technical).not.toContain('event="Severe Thunderstorm Warning"');
  });

  it('resolves upper-case event strings (context-label path)', () => {
    const hook = resolveAlertHook('FLASH FLOOD WARNING');
    expect(hook.id).toBe('alert.Flash Flood Warning');
  });

  it.each(CURATED_WARNING_EVENTS)('resolves "%s" to its own curated hook', (event) => {
    const hook = resolveAlertHook(event);
    expect(hook.id).toBe(`alert.${event}`);
  });

  it('builds a generic-but-accurate fallback for unknown events', () => {
    const hook = resolveAlertHook('DUST STORM WARNING', {
      severity: 'Severe',
      areaDesc: 'Phoenix metro',
      description: '...DUST STORM WARNING REMAINS IN EFFECT UNTIL 8 PM MST... '.repeat(20),
      expires: '2026-08-04T03:00:00+00:00',
    });
    // Fallback is built from THIS alert's fields — event name included…
    expect(hook.matchLabel).toBe('Dust Storm Warning');
    expect(hook.depths.technical).toContain('event="Dust Storm Warning"');
    expect(hook.depths.technical).toContain('severity=Severe');
    expect(hook.depths.technical).toContain('Phoenix metro');
    expect(hook.depths.technical).toContain('2026-08-04T03:00:00+00:00');
    // …and it cannot contain another event's curated copy.
    expect(hook.depths.technical).not.toContain('Severe Thunderstorm Warning');
    expect(hook.depths.plain).toContain('Dust Storm Warning');
    // Description excerpt is capped (~300 chars + ellipsis).
    expect(hook.depths.technical.length).toBeLessThan(700);
    expect(hook.depths.technical).toContain('…');
  });

  it('fallback without optional fields still names the actual event', () => {
    const hook = resolveAlertHook('Blue Alert');
    expect(hook.matchLabel).toBe('Blue Alert');
    expect(hook.depths.technical).toContain('event="Blue Alert"');
    expect(hook.depths.applied.length).toBeGreaterThan(0);
  });
});

describe('isMapProductHook', () => {
  it('flags every map-product prefix', () => {
    for (const p of MAP_PRODUCT_PREFIXES) {
      expect(isMapProductHook(`${p}anything`), `${p} should be a map product`).toBe(true);
    }
    expect(isMapProductHook('alert.Flash Flood Warning')).toBe(true);
    expect(isMapProductHook('probsevere.probtor')).toBe(true);
    expect(isMapProductHook('sounding.cape')).toBe(true);
  });

  it('leaves non-map contexts alone', () => {
    expect(isMapProductHook('home.threat')).toBe(false);
    expect(isMapProductHook('nws.forecast')).toBe(false);
  });
});
