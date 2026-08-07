// Per-mode overlay ownership (v11 Wave 2C) — the SPC/NWS overlay families
// (outlooks, watches, warnings, MCDs, ProbSevere) belong to the RADAR mode:
// default ON there, default OFF in every other mode so SATELLITE/OBS/etc.
// stay clean. Any mode can opt back in via its panel's OVERLAYS section, and
// each mode's choices persist separately
// (localStorage `updraft:overlays:{mode}:v1`).
//
// Pure + synchronous (localStorage guarded) so it is fully unit-testable.

import type { LiveMode } from './map-utils';

/** The radar-family overlay keys (subset of LiveLayers boolean toggles). */
export const OVERLAY_KEYS = [
  'cat',
  'torn',
  'hail',
  'wind',
  'watches',
  'warnings',
  'mcd',
  'sps',
  'probsevere',
] as const;
export type OverlayKey = (typeof OVERLAY_KEYS)[number];

export type OverlayState = Record<OverlayKey, boolean>;

/** RADAR-mode defaults — the full severe-weather stack ON (mirrors
 * DEFAULT_LAYERS in useLiveData.ts; probabilistic contours stay opt-in). */
export const RADAR_OVERLAY_DEFAULTS: OverlayState = {
  cat: true,
  torn: false,
  hail: false,
  wind: false,
  watches: true,
  warnings: true,
  mcd: true,
  sps: true,
  probsevere: true,
};

/** Every non-RADAR mode starts with the whole radar family OFF ("you should
 * not be able to see the outlooks when viewing other panels unless you want
 * to"). */
export const QUIET_OVERLAY_DEFAULTS: OverlayState = {
  cat: false,
  torn: false,
  hail: false,
  wind: false,
  watches: false,
  warnings: false,
  mcd: false,
  sps: false,
  probsevere: false,
};

/** Mode ownership map: which defaults a mode starts from. RADAR owns the
 * overlay family; LSR is separately OBS-owned (not an overlay key). */
export function overlayDefaultsForMode(mode: LiveMode): OverlayState {
  return mode === 'radar' ? { ...RADAR_OVERLAY_DEFAULTS } : { ...QUIET_OVERLAY_DEFAULTS };
}

/** True when any outlook (categorical or probabilistic) is visible — gates
 * the 1/2/3 outlook-day keyboard shortcut to modes that show outlooks. */
export function outlooksVisible(o: OverlayState): boolean {
  return o.cat || o.torn || o.hail || o.wind;
}

/** localStorage key for one mode's persisted overlay choices. */
export function overlayStorageKey(mode: LiveMode): string {
  return `updraft:overlays:${mode}:v1`;
}

/** Read one mode's persisted overlay overrides (unknown keys/junk dropped;
 * storage blocked → empty). */
export function readOverlayPrefs(mode: LiveMode): Partial<OverlayState> {
  try {
    const raw = window.localStorage.getItem(overlayStorageKey(mode));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed == null || typeof parsed !== 'object') return {};
    const out: Partial<OverlayState> = {};
    for (const k of OVERLAY_KEYS) {
      const v = (parsed as Record<string, unknown>)[k];
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist one overlay choice for a mode (storage blocked → no-op). */
export function writeOverlayPref(mode: LiveMode, key: OverlayKey, value: boolean): void {
  try {
    const cur = readOverlayPrefs(mode);
    cur[key] = value;
    window.localStorage.setItem(overlayStorageKey(mode), JSON.stringify(cur));
  } catch {
    /* storage unavailable */
  }
}

/** Effective overlay state for a mode: RADAR reads the URL-synced layer
 * state (its defaults); every other mode reads its persisted overrides over
 * the quiet defaults. `persisted` = readOverlayPrefs(mode). */
export function effectiveOverlays(
  mode: LiveMode,
  radarLayers: OverlayState,
  persisted: Partial<OverlayState> = {},
): OverlayState {
  if (mode === 'radar') return { ...radarLayers };
  return { ...QUIET_OVERLAY_DEFAULTS, ...persisted };
}
