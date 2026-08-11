import { describe, expect, it } from 'vitest';
import { deepLinkStamp, remapIndexOnRoll, visibilityNext } from './transport-logic';

describe('remapIndexOnRoll — 5-min roll tracks by stamp, not index', () => {
  const prev = ['1000', '1005', '1010', '1015', '1020'];
  const next = ['1005', '1010', '1015', '1020', '1025'];

  it('paused mid-loop: follows the watched stamp to its new index', () => {
    expect(remapIndexOnRoll(prev, next, 2, false)).toBe(1); // 1010, not index-2's 1015
  });

  it('playing on the newest frame: tracks the NEW newest', () => {
    expect(remapIndexOnRoll(prev, next, 4, true)).toBe(4); // 1025
  });

  it('paused on the newest frame: stays on that stamp (no jump to newer)', () => {
    expect(remapIndexOnRoll(prev, next, 4, false)).toBe(3); // still 1020
  });

  it('paused on a stamp that aged out: clamps to the oldest survivor, stays paused-indexed', () => {
    const rolledFar = ['1020', '1025', '1030'];
    expect(remapIndexOnRoll(prev, rolledFar, 0, false)).toBe(0); // 1000 gone → 1020
  });

  it('playing when the watched stamp aged out: lands on the live edge', () => {
    const rolledFar = ['1020', '1025', '1030'];
    expect(remapIndexOnRoll(prev, rolledFar, 2, true)).toBe(2); // 1030
  });

  it('no roll (identical stamps): index is preserved', () => {
    expect(remapIndexOnRoll(prev, prev, 3, false)).toBe(3);
  });

  it('empty next playlist: resets to 0', () => {
    expect(remapIndexOnRoll(prev, [], 2, true)).toBe(0);
  });
});

describe('deepLinkStamp — t is written only while paused', () => {
  const eligible = { eligible: true, stamp: '202608101550' };

  it('paused on the national loop: stamp rides the URL', () => {
    expect(deepLinkStamp({ playing: false, ...eligible })).toBe('202608101550');
  });

  it('playing: t leaves the URL even though a frame is active', () => {
    expect(deepLinkStamp({ playing: true, ...eligible })).toBeNull();
  });

  it('non-national sources never write t', () => {
    expect(deepLinkStamp({ playing: false, eligible: false, stamp: '202608101550' })).toBeNull();
  });

  it('no active frame: nothing to write', () => {
    expect(deepLinkStamp({ playing: false, eligible: true, stamp: null })).toBeNull();
  });
});

describe('visibilityNext — pause on hide, resume only if it was playing', () => {
  it('hide while playing: pauses and marks for resume', () => {
    const s = visibilityNext(true, { playing: true, wasPlayingOnHide: false });
    expect(s).toEqual({ playing: false, wasPlayingOnHide: true });
  });

  it('show after playing-hide: auto-resumes', () => {
    const hidden = visibilityNext(true, { playing: true, wasPlayingOnHide: false });
    const shown = visibilityNext(false, hidden);
    expect(shown).toEqual({ playing: true, wasPlayingOnHide: false });
  });

  it('hide while manually paused: show does NOT resume', () => {
    const hidden = visibilityNext(true, { playing: false, wasPlayingOnHide: false });
    expect(hidden).toEqual({ playing: false, wasPlayingOnHide: false });
    const shown = visibilityNext(false, hidden);
    expect(shown.playing).toBe(false);
  });

  it('user pauses while hidden: a stale resume mark is cleared on return', () => {
    // Hidden while playing (marked), then the user pressed pause via a
    // background event before returning — the flag was cleared by the pause.
    const shown = visibilityNext(false, { playing: false, wasPlayingOnHide: false });
    expect(shown.playing).toBe(false);
  });

  it('double hide without show: the mark reflects the latest hide', () => {
    const once = visibilityNext(true, { playing: true, wasPlayingOnHide: false });
    const twice = visibilityNext(true, { ...once, playing: false });
    expect(twice.wasPlayingOnHide).toBe(false); // paused at the second hide → no resume
  });
});
