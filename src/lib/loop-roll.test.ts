import { describe, expect, it } from 'vitest';
import { planLoopRoll } from './loop-roll';

const stamps = (prefixes: string[]) => prefixes;

describe('planLoopRoll (radar loop roll-forward source reuse)', () => {
  it('a 1-frame roll reuses N−1 slots and changes exactly the recycled one', () => {
    const prev = stamps(['a', 'b', 'c', 'd']); // oldest → newest
    const next = stamps(['b', 'c', 'd', 'e']); // rolled forward one frame
    const plan = planLoopRoll(prev, next);
    expect(plan.reuse).toBe(true);
    // Carried-over frames keep their original slots; the new tail frame takes
    // the freed slot 0 (the dropped oldest frame's source).
    expect(plan.slots).toEqual(['e', 'b', 'c', 'd']);
    expect(plan.changed).toEqual([0]);
    // Every next-playlist stamp is placed exactly once.
    expect([...plan.slots].sort()).toEqual([...next].sort());
  });

  it('a multi-step catch-up roll changes only the k rolled slots', () => {
    const prev = stamps(['a', 'b', 'c', 'd', 'e', 'f']);
    const next = stamps(['d', 'e', 'f', 'g', 'h', 'i']); // rolled forward 3
    const plan = planLoopRoll(prev, next);
    expect(plan.reuse).toBe(true);
    expect(plan.changed).toHaveLength(3);
    for (const s of next) expect(plan.slots).toContain(s);
    // Untouched slots kept their stamps.
    expect(plan.slots[3]).toBe('d');
    expect(plan.slots[5]).toBe('f');
  });

  it('identity (same playlist re-applied) changes nothing', () => {
    const prev = stamps(['a', 'b', 'c']);
    const plan = planLoopRoll(prev, ['a', 'b', 'c']);
    expect(plan.reuse).toBe(true);
    expect(plan.changed).toEqual([]);
  });

  it('falls back to a full rebuild on count change, empty slots, or no overlap', () => {
    expect(planLoopRoll([], ['a', 'b']).reuse).toBe(false);
    expect(planLoopRoll(['a', 'b', 'c'], ['a', 'b']).reuse).toBe(false); // span change
    expect(planLoopRoll(['a', 'b'], ['c', 'd']).reuse).toBe(true); // disjoint but same count — all slots recycled
    expect(planLoopRoll(['a', 'b'], ['c', 'd']).changed).toHaveLength(2);
  });
});
