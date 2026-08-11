import { describe, expect, it } from "vitest";
import {
  LOOP_BASE_MS,
  LOOP_NEWEST_DWELL_MS,
  LOOP_NOT_READY_RETRY_MS,
  frameDwellMs,
  isDwellFrame,
  nextFrameIndex,
} from "./loop-pacer";

describe("loop pacer (v14 Wave 8)", () => {
  it("dwells only on the newest frame of a multi-frame loop", () => {
    expect(isDwellFrame(9, 10)).toBe(true); // newest of the 1H playlist
    expect(isDwellFrame(8, 10)).toBe(false);
    expect(isDwellFrame(0, 10)).toBe(false);
    expect(isDwellFrame(0, 1)).toBe(false); // single frame: no dwell
    expect(isDwellFrame(0, 0)).toBe(false);
  });

  it("frameDwellMs applies the newest-frame dwell, never less than base", () => {
    const base = LOOP_BASE_MS / 2; // 2× speed
    expect(frameDwellMs(0, 10, base)).toBe(base);
    expect(frameDwellMs(9, 10, base)).toBe(LOOP_NEWEST_DWELL_MS);
    // A pathological dwell below base never shortens the cadence.
    expect(frameDwellMs(9, 10, base, 100)).toBe(base);
  });

  it("nextFrameIndex wraps last → first", () => {
    expect(nextFrameIndex(0, 10)).toBe(1);
    expect(nextFrameIndex(9, 10)).toBe(0);
    expect(nextFrameIndex(0, 0)).toBe(0);
  });

  it("ships sane constants", () => {
    expect(LOOP_BASE_MS).toBe(900);
    expect(LOOP_NEWEST_DWELL_MS).toBeGreaterThanOrEqual(1500);
    expect(LOOP_NEWEST_DWELL_MS).toBeLessThanOrEqual(2000);
    expect(LOOP_NOT_READY_RETRY_MS).toBeLessThan(LOOP_BASE_MS);
  });
});
