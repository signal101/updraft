// Press-and-hold timing (v11 Wave 2A) — pure helpers behind the RADAR-mode
// press-and-hold → nearest NEXRAD site gesture. Kept pure so the timing and
// cancellation rules are unit-testable without a map; LiveMap drives them
// from pointer/touch events and a rAF clock.

/** Hold duration that completes the gesture. */
export const PRESS_HOLD_MS = 600;
/** Pointer travel that cancels the gesture (a drag, not a hold). */
export const PRESS_HOLD_TOLERANCE_PX = 10;

/** Radial-indicator progress, clamped to [0, 1]. */
export function pressHoldProgress(elapsedMs: number, thresholdMs: number = PRESS_HOLD_MS): number {
  if (thresholdMs <= 0) return 1;
  const p = elapsedMs / thresholdMs;
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

/** True once the hold has met the threshold. The boundary itself completes
 * (elapsed === threshold → progress 1 → fire). */
export function pressHoldComplete(elapsedMs: number, thresholdMs: number = PRESS_HOLD_MS): boolean {
  return elapsedMs >= thresholdMs;
}

/** True when pointer travel exceeds the slop tolerance — the gesture is a
 * drag and must be cancelled. Uses the Euclidean distance so diagonal drift
 * counts the same as axis-aligned movement. */
export function pressHoldMoved(
  dx: number,
  dy: number,
  tolerancePx: number = PRESS_HOLD_TOLERANCE_PX,
): boolean {
  return Math.hypot(dx, dy) > tolerancePx;
}
