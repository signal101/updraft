// Dual-pane compare store (v11 Wave 2A) — the small pure store that owns the
// split-view TOPOLOGY for /live: whether the right pane exists, which pane is
// active (the layers panel + mode keys target it), and whether the two
// cameras are linked. The LEFT pane's full live-state stays in Live.tsx
// (single-pane mode is byte-identical to the pre-split behavior); the right
// pane is a second instance of the live-state shape owned by ComparePane.
// Deep link: &pane=<right-pane mode> (omitted = single pane).

import { LIVE_MODES } from './map-utils';
import type { LiveMode } from './map-utils';

export type PaneId = 'left' | 'right';

export interface PanesState {
  /** Dual-pane compare on. The ≥1280px breakpoint gate lives in Live.tsx —
   * the store itself is breakpoint-agnostic so state survives resizes. */
  split: boolean;
  /** Which pane the layers panel + mode keyboard shortcuts target. */
  active: PaneId;
  /** Camera sync (moving one map moves the other). Loop-guarded in Live.tsx. */
  linked: boolean;
  /** Right-pane mode — the only per-pane field the URL carries (&pane=). */
  rightMode: LiveMode;
}

/** Parse the &pane= deep link (right-pane mode). Null when absent/invalid —
 * null means single pane. */
export function parsePaneParam(v: string | null | undefined): LiveMode | null {
  if (!v) return null;
  const t = v.trim().toLowerCase();
  return (LIVE_MODES as readonly string[]).includes(t) ? (t as LiveMode) : null;
}

/** Initial store from the deep link: &pane=radar → split with a RADAR right
 * pane; no param → single pane (left only). The right pane defaults to a
 * mode that contrasts with the RADAR-default left pane. */
export function createPanesState(rightMode: LiveMode | null): PanesState {
  return {
    split: rightMode != null,
    active: 'left',
    linked: true,
    rightMode: rightMode ?? 'models',
  };
}

export type PanesAction =
  | { type: 'toggleSplit' }
  | { type: 'setActive'; pane: PaneId }
  | { type: 'setLinked'; linked: boolean }
  | { type: 'setRightMode'; mode: LiveMode };

export function panesReducer(s: PanesState, a: PanesAction): PanesState {
  switch (a.type) {
    case 'toggleSplit': {
      const split = !s.split;
      // Collapsing to one pane always returns focus to the (only) left pane.
      return { ...s, split, active: split ? s.active : 'left' };
    }
    case 'setActive':
      // Without a right pane there is nothing else to activate.
      return s.split && s.active !== a.pane ? { ...s, active: a.pane } : s;
    case 'setLinked':
      return s.linked === a.linked ? s : { ...s, linked: a.linked };
    case 'setRightMode':
      return s.rightMode === a.mode ? s : { ...s, rightMode: a.mode };
  }
}

/** Serialize for the deep link: the right pane's mode while split, else null
 * (param omitted → the link reopens as a single pane). */
export function serializePaneParam(s: PanesState): string | null {
  return s.split ? s.rightMode : null;
}
