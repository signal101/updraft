// Per-mode layer ownership (v11 Wave 2C, generalized to the FULL toggle set
// in v15): the layer toggles — radar, outlooks, watches, warnings, MCDs,
// SPS, ProbSevere, LSR, and the raster opacity — are scoped to the active
// mode. RADAR mode defaults to the full severe-weather stack ON (ProbSevere
// stays opt-in); every other mode defaults quiet so SATELLITE/MODELS/etc.
// stay clean, with OBS owning the LSR default. Any mode can opt back in via
// its panel's OVERLAYS section, and each mode's choices persist separately
// (localStorage `updraft:layers:{mode}:v2` — the v2 key is an intentional
// reset from v1 so the new ProbSevere-off default reaches everyone; v1
// values are NOT migrated).
//
// Pure + synchronous (localStorage guarded) so it is fully unit-testable.

import type { LiveMode } from './map-utils';

/** The per-mode persisted boolean layer toggles (subset of LiveLayers). */
export const OVERLAY_KEYS = [
  'radar',
  'cat',
  'torn',
  'hail',
  'wind',
  'watches',
  'warnings',
  'mcd',
  'sps',
  'probsevere',
  'lsr',
] as const;
export type OverlayKey = (typeof OVERLAY_KEYS)[number];

export type OverlayState = Record<OverlayKey, boolean>;

/** Every persisted layer key: the boolean toggles plus the raster opacity
 * (0.25–1, shared by the RADAR and OBS raster panels). */
export type LayerPrefKey = OverlayKey | 'radarOpacity';

/** One mode's persisted overrides: boolean toggles + optional opacity. */
export type LayerPrefs = Partial<OverlayState> & { radarOpacity?: number };

/** RADAR-mode defaults — the full severe-weather stack ON (mirrors
 * DEFAULT_LAYERS in useLiveData.ts; ProbSevere stays opt-in). */
export const RADAR_OVERLAY_DEFAULTS: OverlayState = {
  radar: true,
  cat: true,
  torn: false,
  hail: false,
  wind: false,
  watches: true,
  warnings: true,
  mcd: true,
  sps: true,
  probsevere: false,
  lsr: true,
};

/** Every non-RADAR mode starts with the whole radar family OFF ("you should
 * not be able to see the outlooks when viewing other panels unless you want
 * to"). */
export const QUIET_OVERLAY_DEFAULTS: OverlayState = {
  radar: false,
  cat: false,
  torn: false,
  hail: false,
  wind: false,
  watches: false,
  warnings: false,
  mcd: false,
  sps: false,
  probsevere: false,
  lsr: false,
};

/** OBS mode owns the Local Storm Reports layer — its one default-ON entry. */
export const OBS_OVERLAY_DEFAULTS: OverlayState = { ...QUIET_OVERLAY_DEFAULTS, lsr: true };

/** Mode ownership map: which defaults a mode starts from. */
export function overlayDefaultsForMode(mode: LiveMode): OverlayState {
  if (mode === 'radar') return { ...RADAR_OVERLAY_DEFAULTS };
  if (mode === 'obs') return { ...OBS_OVERLAY_DEFAULTS };
  return { ...QUIET_OVERLAY_DEFAULTS };
}

/** True when any outlook (categorical or probabilistic) is visible — gates
 * the 1/2/3 outlook-day keyboard shortcut to modes that show outlooks. */
export function outlooksVisible(o: OverlayState): boolean {
  return o.cat || o.torn || o.hail || o.wind;
}

/** localStorage key for one mode's persisted layer choices (v2 — see the
 * header note on the intentional reset). */
export function overlayStorageKey(mode: LiveMode): string {
  return `updraft:layers:${mode}:v2`;
}

/** Read one mode's persisted layer overrides (unknown keys/junk dropped;
 * opacity must be a number in the 0.25–1 slider range; storage blocked →
 * empty). */
export function readOverlayPrefs(mode: LiveMode): LayerPrefs {
  try {
    const raw = window.localStorage.getItem(overlayStorageKey(mode));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed == null || typeof parsed !== 'object') return {};
    const out: LayerPrefs = {};
    for (const k of OVERLAY_KEYS) {
      const v = (parsed as Record<string, unknown>)[k];
      if (typeof v === 'boolean') out[k] = v;
    }
    const opacity = (parsed as Record<string, unknown>).radarOpacity;
    if (typeof opacity === 'number' && opacity >= 0.25 && opacity <= 1) {
      out.radarOpacity = opacity;
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist one layer choice for a mode (storage blocked → no-op). */
export function writeOverlayPref(mode: LiveMode, key: LayerPrefKey, value: boolean | number): void {
  try {
    const cur = readOverlayPrefs(mode);
    if (key === 'radarOpacity') {
      if (typeof value === 'number') cur.radarOpacity = value;
    } else {
      cur[key] = Boolean(value);
    }
    window.localStorage.setItem(overlayStorageKey(mode), JSON.stringify(cur));
  } catch {
    /* storage unavailable */
  }
}

/** Effective overlay state for a mode: RADAR reads the URL-synced layer
 * state (its defaults); every other mode reads its persisted overrides over
 * its mode-appropriate defaults. `persisted` = readOverlayPrefs(mode). */
export function effectiveOverlays(
  mode: LiveMode,
  radarLayers: OverlayState,
  persisted: Partial<OverlayState> = {},
): OverlayState {
  if (mode === 'radar') return { ...radarLayers };
  return { ...overlayDefaultsForMode(mode), ...persisted };
}
