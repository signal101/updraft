// Transport command channel (T3) — the frame-advance clock lives INSIDE
// LiveMap (a rAF pacer that swaps frames via map.setPaintProperty /
// setLayoutProperty directly), so the owner page publishes play/pause/speed/
// index-reset through a STABLE ref object instead of props: a per-frame prop
// would re-render the whole map component every tick. LiveMap reports the
// visible index back through a callback ref for the transport UI only.
//
// The adoption rule (when LiveMap's internal per-target index follows the
// command object) is pure and unit-tested here.

/** Which animated source the unified transport currently drives. */
export type TransportTarget = 'model' | 'national' | 'satellite' | 'site';

export type TransportIndices = Record<TransportTarget, number>;

/**
 * The command object the owner rewrites every render (same identity — pass
 * the REF, never a fresh object, to the memoized map):
 * - `target/playing/speed` — the pacer's inputs. `target: null` = no active
 *   transport (the pacer idles).
 * - `indices` — the owner's authoritative index per target, consulted when
 *   the transport target CHANGES (mode switch away/back restores each
 *   mode's own index).
 * - `jumpNonce/jumpTarget/jumpToIndex` — one-shot external index resets
 *   (‹ › steppers, timeline dot clicks, roll-by-stamp remaps, playlist
 *   resets). The owner bumps `jumpNonce` per reset; the payload rides the
 *   jump fields (NOT `indices`) so a not-yet-rendered owner state update
 *   can never be read stale.
 */
export interface TransportCommand {
  target: TransportTarget | null;
  playing: boolean;
  speed: number;
  indices: TransportIndices;
  jumpNonce: number;
  jumpTarget: TransportTarget;
  jumpToIndex: number;
}

/** What the adoption pass consumed on the previous call. */
export interface TransportSeen {
  target: TransportTarget | null | undefined;
  nonce: number;
}

export interface TransportAdoption {
  kind: 'target' | 'jump';
  target: TransportTarget;
}

/**
 * Sync the map's internal per-target index record (`idx`, mutated in place)
 * with the command object. Returns what changed so the caller can re-apply
 * frame visibility — 'target' (a transport-target swap adopted the owner's
 * index for the new target) and/or 'jump' (an external index reset).
 * Idempotent: the `seen` record dedupes repeat calls, so the render-body
 * pass and the rAF pacer pass never double-apply.
 */
export function adoptTransportCommand(
  seen: TransportSeen,
  cmd: TransportCommand,
  idx: TransportIndices,
): TransportAdoption[] {
  const out: TransportAdoption[] = [];
  if (cmd.target !== seen.target) {
    seen.target = cmd.target;
    if (cmd.target) {
      idx[cmd.target] = cmd.indices[cmd.target];
      out.push({ kind: 'target', target: cmd.target });
    }
  }
  if (cmd.jumpNonce !== seen.nonce) {
    seen.nonce = cmd.jumpNonce;
    idx[cmd.jumpTarget] = cmd.jumpToIndex;
    out.push({ kind: 'jump', target: cmd.jumpTarget });
  }
  return out;
}

/** Initial command-object value for the owner's ref (deep-link-safe: the
 * boot index rides `indices` AND the initial jump payload). */
export function initialTransportCommand(indices: TransportIndices): TransportCommand {
  return {
    target: null,
    playing: false,
    speed: 1,
    indices: { ...indices },
    jumpNonce: 0,
    jumpTarget: 'national',
    jumpToIndex: indices.national,
  };
}
