// Inspect-priority regression: a mesoscale discussion polygon must beat the
// outlook contours it overlaps. Before the 'mcd' entry existed, clicks
// inside an MD fell through to the SPC outlook layers beneath it.

import { describe, expect, it } from 'vitest';
import { INSPECT_ORDER } from './LiveMap';

describe('INSPECT_ORDER', () => {
  it('contains mcd between watch and the outlook layers', () => {
    const kinds = INSPECT_ORDER.map(([, kind]) => kind);
    const watch = kinds.indexOf('watch');
    const mcd = kinds.indexOf('mcd');
    const firstOutlook = Math.min(
      kinds.indexOf('outlook-torn'),
      kinds.indexOf('outlook-hail'),
      kinds.indexOf('outlook-wind'),
      kinds.indexOf('outlook-cat'),
    );
    expect(mcd).toBeGreaterThanOrEqual(0);
    expect(watch).toBeGreaterThanOrEqual(0);
    expect(firstOutlook).toBeGreaterThanOrEqual(0);
    expect(mcd).toBeGreaterThan(watch);
    expect(mcd).toBeLessThan(firstOutlook);
  });

  it('keeps warnings and ProbSevere/LSR above watches and MCDs', () => {
    const kinds = INSPECT_ORDER.map(([, kind]) => kind);
    const mcd = kinds.indexOf('mcd');
    expect(kinds.indexOf('warning')).toBeLessThan(mcd);
    expect(kinds.indexOf('probsevere')).toBeLessThan(mcd);
    expect(kinds.indexOf('lsr')).toBeLessThan(mcd);
  });
});
