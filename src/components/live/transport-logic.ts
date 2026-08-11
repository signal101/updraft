// Pure transport-state helpers for the Live page loop — extracted so the
// roll-forward remap, the `t` deep-link write rule, and the tab-hide
// pause/resume decision are unit-testable without mounting the page.

/**
 * Remap the active frame index across a 5-min content roll by STAMP, never
 * by position — the same index in the rolled playlist points at a frame 5
 * min newer, so index-keeping silently jumps the view.
 *
 * Rules (Live.tsx roll interval + span presets):
 * - The watched stamp still exists → follow it to its new index.
 * - Playing AND the watched frame was the newest → track the NEW newest
 *   (the live edge is what "playing" means).
 * - Paused on a stamp that aged out of the window → clamp to the oldest
 *   still-available frame (index 0, the nearest survivor — rolls drop the
 *   oldest edge) and STAY paused. Rolling never changes the playing flag.
 */
export function remapIndexOnRoll(
  prevStamps: readonly string[],
  nextStamps: readonly string[],
  prevIndex: number,
  playing: boolean,
): number {
  if (nextStamps.length === 0) return 0;
  const prevKey = prevStamps[prevIndex];
  const wasNewest = prevIndex >= prevStamps.length - 1;
  if (prevKey != null) {
    const idx = nextStamps.indexOf(prevKey);
    if (idx >= 0) {
      if (playing && wasNewest) return nextStamps.length - 1;
      return idx;
    }
  }
  // Stamp aged out (or the previous index was out of range): the live edge
  // when playing, the oldest survivor when paused.
  return playing ? nextStamps.length - 1 : 0;
}

/**
 * The `t=YYYYMMDDHHMM` URL param is a deep link to ONE specific paused scan.
 * It is written ONLY while paused on the national USCOMP loop (eligible);
 * the moment playback (re)starts it leaves the URL (camera/layers stay).
 */
export function deepLinkStamp(opts: {
  playing: boolean;
  eligible: boolean;
  stamp: string | null;
}): string | null {
  return !opts.playing && opts.eligible ? opts.stamp : null;
}

export interface VisibilityTransport {
  playing: boolean;
  /** Was the loop playing when the tab went hidden? Drives auto-resume. */
  wasPlayingOnHide: boolean;
}

/**
 * Tab-hide pause with auto-resume: hiding always pauses but REMEMBERS the
 * prior playing flag; becoming visible resumes only when the loop was
 * playing at hide time. A user who manually paused before hiding returns to
 * a still-paused loop — we never unpause behind their back.
 */
export function visibilityNext(hidden: boolean, cur: VisibilityTransport): VisibilityTransport {
  if (hidden) return { playing: false, wasPlayingOnHide: cur.playing };
  if (cur.wasPlayingOnHide) return { playing: true, wasPlayingOnHide: false };
  return cur;
}
