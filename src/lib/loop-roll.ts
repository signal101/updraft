// Loop roll-forward planner (v11 Wave 2D) — kills per-roll source churn.
// The national radar loop rebuilds when the frame list rolls forward every
// 5 min. Naively that means removing + re-adding ALL N raster sources, which
// makes MapLibre re-init every source and dump its internal tile cache — the
// whole loop re-fetches on every roll. This planner instead aligns the new
// playlist onto the EXISTING source slots by stamp identity: frames already
// loaded keep their source (and its warm tile cache); only the slot(s) whose
// stamp actually changed are updated in place (source.setTiles) or rebuilt
// individually. A 1-frame roll touches exactly 1 of N sources.

export interface LoopRollPlan {
  /** True when the existing slots can be reused (same count, placeable
   * stamps); false → caller does a full rebuild. */
  reuse: boolean;
  /** Slot index → frame stamp that slot should hold after the roll
   * (only meaningful when reuse=true; same length as nextStamps). */
  slots: string[];
  /** Slot indexes whose stamp CHANGED — the only sources to touch. */
  changed: number[];
}

const NO_REUSE: LoopRollPlan = { reuse: false, slots: [], changed: [] };

/**
 * Align `nextStamps` (the new playlist, oldest → newest) onto the existing
 * source slots (`prevSlots`: slot index → stamp currently loaded). Stamps
 * already present keep their slot; new stamps take the slots freed by
 * dropped stamps (lowest slot index first — typically the oldest slots).
 */
export function planLoopRoll(prevSlots: readonly string[], nextStamps: readonly string[]): LoopRollPlan {
  if (prevSlots.length === 0 || prevSlots.length !== nextStamps.length) return NO_REUSE;

  const prevSlotOf = new Map<string, number>();
  prevSlots.forEach((stamp, i) => {
    if (!prevSlotOf.has(stamp)) prevSlotOf.set(stamp, i);
  });

  const slots: Array<string | null> = new Array<string | null>(nextStamps.length).fill(null);
  const usedSlots = new Set<number>();
  const unplaced: string[] = [];
  for (const stamp of nextStamps) {
    const slot = prevSlotOf.get(stamp);
    if (slot !== undefined && !usedSlots.has(slot) && !slots.includes(stamp)) {
      slots[slot] = stamp;
      usedSlots.add(slot);
    } else {
      unplaced.push(stamp);
    }
  }

  const freeSlots: number[] = [];
  for (let i = 0; i < prevSlots.length; i++) {
    if (!usedSlots.has(i)) freeSlots.push(i);
  }
  if (unplaced.length > freeSlots.length) return NO_REUSE;
  unplaced.forEach((stamp, i) => {
    slots[freeSlots[i]] = stamp;
  });

  const finalSlots: string[] = [];
  for (const s of slots) {
    if (s == null) return NO_REUSE; // unreachable given the counts, but honest
    finalSlots.push(s);
  }

  const changed: number[] = [];
  finalSlots.forEach((stamp, i) => {
    if (prevSlots[i] !== stamp) changed.push(i);
  });
  return { reuse: true, slots: finalSlots, changed };
}
