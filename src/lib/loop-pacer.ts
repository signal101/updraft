// Loop frame pacing (v14 Wave 8) — the transport play-loop doctrine, pure
// and unit-tested here; Live.tsx runs the clock. Three rules:
//
//   1. Self-correcting clock: the scheduler re-anchors every step off
//      performance.now() so timer drift never accumulates (a bare
//      setInterval slides under load and the loop feels uneven).
//   2. Dwell on the newest frame before wrap (RadarScope/WeatherFront
//      behavior): the eye needs ~1.5–2 s on the latest scan to read storm
//      motion; an instant wrap makes the loop strobe.
//   3. Never tear: advancement is GATED on the next frame being fully
//      buffered (the A/B frame engine reports readiness through LiveMap's
//      frameGate) — hold frame k rather than show a half-loaded k+1.
//
// NO time interpolation between frames, ever — interpolated radar lies
// about storm motion.

/** Base per-frame cadence at 1× speed (the transport divides by speed). */
export const LOOP_BASE_MS = 900;
/** How long the NEWEST frame holds before the loop wraps (1×). */
export const LOOP_NEWEST_DWELL_MS = 1800;
/** Retry cadence while the next frame's back buffer is still loading. */
export const LOOP_NOT_READY_RETRY_MS = 150;

/** True when the loop dwells after landing on `index` (the newest frame). */
export function isDwellFrame(index: number, count: number): boolean {
  return count > 1 && index === count - 1;
}

/** Delay after showing frame `index` before advancing. The newest frame
 * dwells; every other frame uses the base cadence. */
export function frameDwellMs(index: number, count: number, baseMs: number, dwellMs = LOOP_NEWEST_DWELL_MS): number {
  return isDwellFrame(index, count) ? Math.max(baseMs, dwellMs) : baseMs;
}

/** Next loop index with wrap (0 when the playlist is empty). */
export function nextFrameIndex(index: number, count: number): number {
  return count > 0 ? (index + 1) % count : 0;
}
