import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QUIET_OVERLAY_DEFAULTS,
  RADAR_OVERLAY_DEFAULTS,
  effectiveOverlays,
  outlooksVisible,
  overlayDefaultsForMode,
  overlayStorageKey,
  readOverlayPrefs,
  writeOverlayPref,
} from './overlays';

describe('overlay mode ownership', () => {
  it('gives RADAR the full overlay family by default', () => {
    const d = overlayDefaultsForMode('radar');
    expect(d).toEqual(RADAR_OVERLAY_DEFAULTS);
    expect(d.cat && d.watches && d.warnings && d.mcd && d.probsevere).toBe(true);
  });

  it('defaults every other mode to a fully quiet overlay set', () => {
    for (const mode of ['models', 'satellite', 'obs', 'soundings'] as const) {
      const d = overlayDefaultsForMode(mode);
      expect(d).toEqual(QUIET_OVERLAY_DEFAULTS);
      expect(Object.values(d).every((v) => v === false)).toBe(true);
    }
  });

  it('scopes effective overlays per mode: radar follows its layer state, other modes follow persisted overrides only', () => {
    const radarLayers = { ...RADAR_OVERLAY_DEFAULTS, watches: false };
    // RADAR mode: the URL-synced layer state wins (watches off here).
    expect(effectiveOverlays('radar', radarLayers, { watches: true }).watches).toBe(false);
    // SATELLITE mode: quiet by default even though radarLayers has them on…
    expect(effectiveOverlays('satellite', radarLayers, {}).cat).toBe(false);
    // …unless the user opted in (persisted override).
    const eff = effectiveOverlays('satellite', radarLayers, { cat: true, warnings: true });
    expect(eff.cat).toBe(true);
    expect(eff.warnings).toBe(true);
    expect(eff.mcd).toBe(false);
  });
});

describe('outlooksVisible', () => {
  it('is true when any outlook layer is on, false when all are off', () => {
    expect(outlooksVisible(RADAR_OVERLAY_DEFAULTS)).toBe(true);
    expect(outlooksVisible(QUIET_OVERLAY_DEFAULTS)).toBe(false);
    expect(outlooksVisible({ ...QUIET_OVERLAY_DEFAULTS, torn: true })).toBe(true);
  });
});

describe('per-mode persistence', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('uses versioned per-mode keys', () => {
    expect(overlayStorageKey('radar')).toBe('updraft:overlays:radar:v1');
    expect(overlayStorageKey('satellite')).toBe('updraft:overlays:satellite:v1');
    expect(overlayStorageKey('obs')).not.toBe(overlayStorageKey('soundings'));
  });

  it('round-trips a per-mode toggle and keeps modes isolated', () => {
    writeOverlayPref('obs', 'warnings', true);
    expect(readOverlayPrefs('obs')).toEqual({ warnings: true });
    // Satellite's store is untouched by the OBS write.
    expect(readOverlayPrefs('satellite')).toEqual({});
    writeOverlayPref('obs', 'mcd', false);
    expect(readOverlayPrefs('obs')).toEqual({ warnings: true, mcd: false });
  });

  it('drops junk payloads and unknown keys', () => {
    window.localStorage.setItem('updraft:overlays:models:v1', '{"cat":true,"bogus":true,"wind":"yes"}');
    expect(readOverlayPrefs('models')).toEqual({ cat: true });
    window.localStorage.setItem('updraft:overlays:models:v1', 'not json');
    expect(readOverlayPrefs('models')).toEqual({});
  });
});
