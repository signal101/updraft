import { describe, expect, it } from 'vitest';
import { buildLiveUrl, CONUS_VIEW } from './map-utils';
import {
  createPanesState,
  panesReducer,
  parsePaneParam,
  serializePaneParam,
} from './panes';

describe('dual-pane store (v11 Wave 2A)', () => {
  it('no &pane= → single pane, left active, cameras linked', () => {
    const s = createPanesState(null);
    expect(s.split).toBe(false);
    expect(s.active).toBe('left');
    expect(s.linked).toBe(true);
  });

  it('&pane=radar → split with a RADAR right pane', () => {
    const s = createPanesState(parsePaneParam('radar'));
    expect(s.split).toBe(true);
    expect(s.rightMode).toBe('radar');
  });

  it('toggleSplit off collapses focus back to the left pane', () => {
    let s = createPanesState('models');
    s = panesReducer(s, { type: 'setActive', pane: 'right' });
    expect(s.active).toBe('right');
    s = panesReducer(s, { type: 'toggleSplit' });
    expect(s.split).toBe(false);
    expect(s.active).toBe('left');
  });

  it('setActive is a no-op while single-pane (nothing else to target)', () => {
    const s = createPanesState(null);
    expect(panesReducer(s, { type: 'setActive', pane: 'right' })).toBe(s);
  });

  it('setRightMode updates only the right mode; same value is identity', () => {
    const s = createPanesState('models');
    expect(panesReducer(s, { type: 'setRightMode', mode: 'models' })).toBe(s);
    const next = panesReducer(s, { type: 'setRightMode', mode: 'satellite' });
    expect(next.rightMode).toBe('satellite');
    expect(next.split).toBe(true);
    expect(next.active).toBe('left');
  });

  it('setLinked toggles camera sync, identity when unchanged', () => {
    const s = createPanesState('radar');
    expect(panesReducer(s, { type: 'setLinked', linked: true })).toBe(s);
    expect(panesReducer(s, { type: 'setLinked', linked: false }).linked).toBe(false);
  });
});

describe('pane deep link (&pane=)', () => {
  it('parses valid modes case-insensitively, rejects junk', () => {
    expect(parsePaneParam('models')).toBe('models');
    expect(parsePaneParam(' RADAR ')).toBe('radar');
    expect(parsePaneParam('satellite')).toBe('satellite');
    expect(parsePaneParam('nadocast')).toBe('nadocast');
    expect(parsePaneParam('nonsense')).toBeNull();
    expect(parsePaneParam(null)).toBeNull();
    expect(parsePaneParam('')).toBeNull();
  });

  it('round-trip: split URL carries the right-pane mode and parses back', () => {
    const s = createPanesState('models');
    const url = buildLiveUrl(CONUS_VIEW, ['radar'], { pane: serializePaneParam(s) });
    const q = new URLSearchParams(url.split('?')[1]);
    expect(parsePaneParam(q.get('pane'))).toBe('models');
    // …and the parsed param rebuilds the same store topology.
    const restored = createPanesState(parsePaneParam(q.get('pane')));
    expect(serializePaneParam(restored)).toBe('models');
  });

  it('round-trip: single pane omits the param entirely', () => {
    const s = createPanesState(null);
    expect(serializePaneParam(s)).toBeNull();
    const url = buildLiveUrl(CONUS_VIEW, ['radar'], { pane: serializePaneParam(s) });
    const q = new URLSearchParams(url.split('?')[1]);
    expect(q.get('pane')).toBeNull();
    expect(createPanesState(parsePaneParam(q.get('pane'))).split).toBe(false);
  });
});
