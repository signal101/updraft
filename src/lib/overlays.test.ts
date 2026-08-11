import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OBS_OVERLAY_DEFAULTS,
  QUIET_OVERLAY_DEFAULTS,
  RADAR_OVERLAY_DEFAULTS,
  effectiveOverlays,
  outlooksVisible,
  overlayDefaultsForMode,
  overlayStorageKey,
  readOverlayPrefs,
  writeOverlayPref,
} from './overlays';

describe('layer mode ownership', () => {
  it('gives RADAR the full layer stack by default — except ProbSevere, which is opt-in', () => {
    const d = overlayDefaultsForMode('radar');
    expect(d).toEqual(RADAR_OVERLAY_DEFAULTS);
    expect(d.radar && d.cat && d.watches && d.warnings && d.mcd && d.sps && d.lsr).toBe(true);
    // Owner directive: ProbSevere defaults OFF everywhere.
    expect(d.probsevere).toBe(false);
  });

  it('defaults every non-RADAR, non-OBS mode to a fully quiet layer set', () => {
    for (const mode of ['models', 'satellite', 'soundings', 'nadocast'] as const) {
      const d = overlayDefaultsForMode(mode);
      expect(d).toEqual(QUIET_OVERLAY_DEFAULTS);
      expect(Object.values(d).every((v) => v === false)).toBe(true);
    }
  });

  it('gives OBS the quiet set plus its own LSR default', () => {
    const d = overlayDefaultsForMode('obs');
    expect(d).toEqual(OBS_OVERLAY_DEFAULTS);
    expect(d.lsr).toBe(true);
    expect(d.warnings && d.cat && d.probsevere).toBe(false);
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
    // NADOCAST mode behaves like any other quiet-by-default mode.
    expect(effectiveOverlays('nadocast', radarLayers, {}).warnings).toBe(false);
    expect(effectiveOverlays('nadocast', radarLayers, { warnings: true }).warnings).toBe(true);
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

  it('uses versioned per-mode keys (v2 — intentional reset from v1)', () => {
    expect(overlayStorageKey('radar')).toBe('updraft:layers:radar:v2');
    expect(overlayStorageKey('satellite')).toBe('updraft:layers:satellite:v2');
    expect(overlayStorageKey('nadocast')).toBe('updraft:layers:nadocast:v2');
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

  it('round-trips the full toggle set including the raster opacity', () => {
    writeOverlayPref('satellite', 'radar', true);
    writeOverlayPref('satellite', 'lsr', true);
    writeOverlayPref('satellite', 'probsevere', true);
    writeOverlayPref('satellite', 'radarOpacity', 0.5);
    expect(readOverlayPrefs('satellite')).toEqual({
      radar: true,
      lsr: true,
      probsevere: true,
      radarOpacity: 0.5,
    });
  });

  it('drops junk payloads, unknown keys, and out-of-range opacity', () => {
    window.localStorage.setItem(
      'updraft:layers:models:v2',
      '{"cat":true,"bogus":true,"wind":"yes","radarOpacity":7}',
    );
    expect(readOverlayPrefs('models')).toEqual({ cat: true });
    window.localStorage.setItem('updraft:layers:models:v2', 'not json');
    expect(readOverlayPrefs('models')).toEqual({});
  });

  it('ignores a v1 payload under the old key (no migration)', () => {
    window.localStorage.setItem('updraft:overlays:obs:v1', '{"warnings":true}');
    expect(readOverlayPrefs('obs')).toEqual({});
  });
});
