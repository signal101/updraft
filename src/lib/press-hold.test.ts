import { describe, expect, it } from 'vitest';
import {
  PRESS_HOLD_MS,
  PRESS_HOLD_TOLERANCE_PX,
  pressHoldComplete,
  pressHoldMoved,
  pressHoldProgress,
} from './press-hold';

describe('press-and-hold timing (600 ms threshold)', () => {
  it('progress ramps 0 → 1 and clamps outside [0, threshold]', () => {
    expect(pressHoldProgress(0)).toBe(0);
    expect(pressHoldProgress(PRESS_HOLD_MS / 2)).toBeCloseTo(0.5, 9);
    expect(pressHoldProgress(PRESS_HOLD_MS)).toBe(1);
    expect(pressHoldProgress(PRESS_HOLD_MS * 3)).toBe(1);
    expect(pressHoldProgress(-50)).toBe(0);
  });

  it('completes at the boundary, never before', () => {
    expect(pressHoldComplete(0)).toBe(false);
    expect(pressHoldComplete(PRESS_HOLD_MS - 1)).toBe(false);
    expect(pressHoldComplete(PRESS_HOLD_MS)).toBe(true);
    expect(pressHoldComplete(PRESS_HOLD_MS + 250)).toBe(true);
  });

  it('movement beyond the slop tolerance cancels; inside it does not', () => {
    expect(pressHoldMoved(0, 0)).toBe(false);
    expect(pressHoldMoved(PRESS_HOLD_TOLERANCE_PX, 0)).toBe(false); // exactly at tolerance = still holding
    expect(pressHoldMoved(PRESS_HOLD_TOLERANCE_PX + 1, 0)).toBe(true);
    // Diagonal drift is Euclidean: 8+8 px beats the 10 px tolerance.
    expect(pressHoldMoved(8, 8)).toBe(true);
    expect(pressHoldMoved(6, 6)).toBe(false);
  });
});
