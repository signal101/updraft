import { describe, expect, it } from 'vitest';
import {
  L2_MAX_ZOOM,
  angleKey,
  cutByNumber,
  cutForAngleProduct,
  cutsByAngle,
  elevationLabel,
  formatVolTime,
  l2ChipModel,
  l2FramesUrl,
  l2StatusUrl,
  l2TileTemplate,
  parseL2Frames,
  parseL2Status,
  resolutionQualifier,
} from './l2';

describe('l2 URL builders', () => {
  it('builds the status URL and tile templates for every product/tilt/vol', () => {
    expect(l2StatusUrl('kohx')).toBe('/api/l2/KOHX/status');
    expect(l2TileTemplate('kohx')).toBe('/api/l2/KOHX/ref/1/{z}/{x}/{y}.png');
    expect(l2TileTemplate('KDMX', 'vel', 2)).toBe('/api/l2/KDMX/vel/2/{z}/{x}/{y}.png');
    expect(l2TileTemplate('KDMX', 'kdp', 5, '20260804_1654')).toBe(
      '/api/l2/KDMX/kdp/5/{z}/{x}/{y}.png?vol=20260804_1654',
    );
    expect(l2FramesUrl('kohx', 'vel')).toBe('/api/l2/KOHX/frames?product=vel');
    expect(L2_MAX_ZOOM).toBe(10);
  });
});

describe('parseL2Status', () => {
  const CUTS = [
    { cut: 1, elevation: 0.53, gateSpacing: 250, radialCount: 720 },
    { cut: 2, elevation: 0.53, gateSpacing: 250, radialCount: 720 },
    { cut: 7, elevation: 1.8, gateSpacing: 250, radialCount: 720 },
  ];

  it('parses a ready payload with cut metadata + product map + srv', () => {
    const s = parseL2Status({
      site: 'KOHX',
      state: 'ready',
      downloading: false,
      volume: 'Level2_KOHX_20260804_1659.ar2v',
      time: '2026-08-04T16:59:16.382Z',
      cuts: CUTS,
      products: { ref: [1, 2, 7], vel: [2, 7], kdp: [1, 7] },
      srv: { motion: { dir: 240, spdKt: 28 } },
      radials: 6399,
      error: null,
    })!;
    expect(s.state).toBe('ready');
    expect(s.cuts!.length).toBe(3);
    expect(s.cuts![0].elevation).toBeCloseTo(0.53);
    expect(s.products!.vel).toEqual([2, 7]);
    expect(s.srv!.motion).toEqual({ dir: 240, spdKt: 28 });
    expect(s.time).toContain('16:59');
  });

  it('parses srv motion null (honest raw-velocity SRV)', () => {
    const s = parseL2Status({ site: 'KOHX', state: 'ready', srv: { motion: null } })!;
    expect(s.srv).toEqual({ motion: null });
  });

  it('rejects malformed payloads', () => {
    expect(parseL2Status(null)).toBeNull();
    expect(parseL2Status({})).toBeNull();
    expect(parseL2Status({ site: 'KOHX', state: 'weird' })).toBeNull();
    expect(parseL2Status('ready')).toBeNull();
    expect(parseL2Status({ site: 'KOHX', state: 'ready', cuts: [{ cut: 'x' }] })).toBeNull();
  });

  it('tolerates missing optional fields', () => {
    const s = parseL2Status({ site: 'KOHX', state: 'downloading' })!;
    expect(s.downloading).toBe(false);
    expect(s.volume).toBeNull();
    expect(s.cuts).toBeNull();
    expect(s.srv).toBeNull();
  });
});

describe('parseL2Frames', () => {
  it('parses a frame list with ready flags', () => {
    const r = parseL2Frames({
      site: 'KOHX',
      cap: 12,
      frames: [
        { vol: '20260804_1649', time: '2026-08-04T16:49:00.000Z', ready: true },
        { vol: '20260804_1654', time: '2026-08-04T16:54:00.000Z', ready: false },
        { vol: '20260804_1659', time: '2026-08-04T16:59:00.000Z', ready: true },
      ],
    })!;
    expect(r.cap).toBe(12);
    expect(r.frames.map((f) => f.vol)).toEqual(['20260804_1649', '20260804_1654', '20260804_1659']);
    expect(r.frames[1].ready).toBe(false);
  });

  it('rejects malformed payloads', () => {
    expect(parseL2Frames(null)).toBeNull();
    expect(parseL2Frames({ site: 'KOHX' })).toBeNull();
    expect(parseL2Frames({ site: 'KOHX', frames: [{ vol: 1 }] })).toBeNull();
  });
});

describe('tilt metadata helpers', () => {
  const status = parseL2Status({
    site: 'KOHX',
    state: 'ready',
    cuts: [
      { cut: 1, elevation: 0.53, gateSpacing: 250, radialCount: 720 },
      { cut: 7, elevation: 1.8, gateSpacing: 250, radialCount: 720 },
    ],
  });

  it('labels cuts by their real elevation angle', () => {
    expect(elevationLabel(0.53)).toBe('0.5°');
    expect(elevationLabel(1.8)).toBe('1.8°');
    expect(cutByNumber(status, 7)!.elevation).toBeCloseTo(1.8);
    expect(cutByNumber(status, 99)).toBeNull();
  });

  it('calls 250 m tilt-1 reflectivity SUPER-RES, anything else LEGACY', () => {
    expect(resolutionQualifier(status)).toBe('SUPER-RES');
    const legacy = parseL2Status({
      site: 'KOHX',
      state: 'ready',
      cuts: [{ cut: 1, elevation: 0.5, gateSpacing: 1000, radialCount: 360 }],
    });
    expect(resolutionQualifier(legacy)).toBe('LEGACY');
    expect(resolutionQualifier(null)).toBe('LEGACY');
  });
});

describe('split-cut tilt selector (angle → cut)', () => {
  // KOHX VCP 212 (verified against the live engine status): split cuts at
  // 0.5°/0.9°/1.3° — surveillance cut carries ref/zdr/cc/kdp, Doppler cut
  // carries vel/srv/sw; high angles carry everything.
  const cuts = [
    { cut: 1, elevation: 0.53, gateSpacing: 250, radialCount: 720 },
    { cut: 2, elevation: 0.48, gateSpacing: 250, radialCount: 720 },
    { cut: 3, elevation: 0.93, gateSpacing: 250, radialCount: 720 },
    { cut: 4, elevation: 0.88, gateSpacing: 250, radialCount: 720 },
    { cut: 5, elevation: 1.32, gateSpacing: 250, radialCount: 720 },
    { cut: 6, elevation: 1.28, gateSpacing: 250, radialCount: 720 },
    { cut: 7, elevation: 1.8, gateSpacing: 250, radialCount: 720 },
    { cut: 8, elevation: 2.4, gateSpacing: 250, radialCount: 720 },
    { cut: 9, elevation: 3.1, gateSpacing: 250, radialCount: 720 },
    { cut: 10, elevation: 4.0, gateSpacing: 250, radialCount: 720 },
    { cut: 11, elevation: 5.1, gateSpacing: 250, radialCount: 720 },
    { cut: 12, elevation: 6.4, gateSpacing: 250, radialCount: 720 },
  ];
  const products = {
    ref: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    vel: [2, 4, 6, 7, 8, 9, 10, 11, 12],
    srv: [2, 4, 6, 7, 8, 9, 10, 11, 12],
    sw: [2, 4, 6, 7, 8, 9, 10, 11, 12],
    zdr: [1, 3, 5, 7, 8, 9, 10, 11, 12],
    cc: [1, 3, 5, 7, 8, 9, 10, 11, 12],
    kdp: [1, 3, 5, 7, 8, 9, 10, 11, 12],
  };

  it('dedupes split cuts into one button per unique elevation angle', () => {
    const angles = cutsByAngle(cuts, products, 'ref');
    expect(angles.map((a) => a.angle)).toEqual([0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4.0, 5.1, 6.4]);
  });

  it('maps each angle to the cut carrying the ACTIVE product', () => {
    // 0.5°: surveillance cut 1 for ref/zdr/cc/kdp, Doppler cut 2 for vel/srv/sw.
    expect(cutForAngleProduct(cuts, products, 0.5, 'ref')).toBe(1);
    expect(cutForAngleProduct(cuts, products, 0.5, 'zdr')).toBe(1);
    expect(cutForAngleProduct(cuts, products, 0.5, 'kdp')).toBe(1);
    expect(cutForAngleProduct(cuts, products, 0.5, 'vel')).toBe(2);
    expect(cutForAngleProduct(cuts, products, 0.5, 'srv')).toBe(2);
    expect(cutForAngleProduct(cuts, products, 0.5, 'sw')).toBe(2);
    // 0.9°/1.3° split pairs follow the same rule.
    expect(cutForAngleProduct(cuts, products, 0.9, 'zdr')).toBe(3);
    expect(cutForAngleProduct(cuts, products, 0.9, 'vel')).toBe(4);
    expect(cutForAngleProduct(cuts, products, 1.3, 'cc')).toBe(5);
    expect(cutForAngleProduct(cuts, products, 1.3, 'vel')).toBe(6);
    // High angles carry everything → the lower cut wins.
    expect(cutForAngleProduct(cuts, products, 1.8, 'vel')).toBe(7);
    expect(cutForAngleProduct(cuts, products, 6.4, 'ref')).toBe(12);
  });

  it('keeps the angle across a product change (ref 0.5° ↔ vel 0.5°)', () => {
    const refAngles = cutsByAngle(cuts, products, 'ref');
    const velAngles = cutsByAngle(cuts, products, 'vel');
    // Current tilt = cut 1 (ref @ 0.5°) → switching to vel keeps 0.5° (cut 2).
    const cur = cuts.find((c) => c.cut === 1)!;
    const target = velAngles.find((a) => angleKey(a.angle) === angleKey(cur.elevation));
    expect(target?.cut).toBe(2);
    // And back: vel cut 2 @ 0.5° → ref cut 1.
    const cur2 = cuts.find((c) => c.cut === 2)!;
    const back = refAngles.find((a) => angleKey(a.angle) === angleKey(cur2.elevation));
    expect(back?.cut).toBe(1);
  });

  it('every returned entry carries the product (no 404 tilt)', () => {
    for (const p of ['ref', 'vel', 'srv', 'sw', 'zdr', 'cc', 'kdp'] as const) {
      for (const a of cutsByAngle(cuts, products, p)) {
        expect(products[p]).toContain(a.cut);
      }
    }
    // Unknown angle → null; missing product map → lowest cut at the angle.
    expect(cutForAngleProduct(cuts, products, 7.7, 'ref')).toBeNull();
    expect(cutForAngleProduct(cuts, null, 0.5, 'vel')).toBe(1);
  });
});

describe('l2ChipModel', () => {
  it('downloading → IEM underlay + downloading chip', () => {
    const m = l2ChipModel('downloading', null);
    // The IEM mosaic paints instantly while the volume downloads — the map
    // is never blank; L2 tiles swap in when the engine flips ready.
    expect(m.tiles).toBe('iem');
    expect(m.chip).toContain('DOWNLOADING LEVEL-2 VOLUME');
    expect(m.tone).toBe('warn');
  });

  it('ready → L2 tiles + engine chip with volume time', () => {
    const m = l2ChipModel('ready', '2026-08-04T16:59:16.382Z');
    expect(m.tiles).toBe('l2');
    expect(m.chip).toBe('RENDERING ENGINE: UPDRAFT L2 · VOL 16:59Z');
    expect(m.tone).toBe('ok');
  });

  it('error → IEM fallback + honest chip', () => {
    const m = l2ChipModel('error', null);
    expect(m.tiles).toBe('iem');
    expect(m.chip).toContain('IEM');
    expect(m.tone).toBe('warn');
  });
});

describe('formatVolTime', () => {
  it('formats HH:MMZ and survives garbage', () => {
    expect(formatVolTime('2026-08-04T16:59:16.382Z')).toBe('16:59Z');
    expect(formatVolTime('not-a-date')).toBe('—');
  });
});
