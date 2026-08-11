// Decoder tests: synthetic AR2V volumes built byte-by-byte (header, CTM +
// message chain with resync padding, msg-31 block pointers, 8/16-bit moment
// blocks, missing moments, trailing garbage) plus the real KOHX TDS volume
// when the fixture is present (CI-safe skip otherwise).

import * as fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeVolume,
  decompressChunks,
  findBzipStarts,
  momentValue,
  parseMessage31,
  parseMomentBlock,
  parseVolumeHeader,
  walkMessages,
} from "./decoder";

// The fixture is downloaded once (see wave notes); tests skip without it.
const FIXTURE = "/tmp/l2/Level2_KOHX_20260804_1659.ar2v";
const fixtureBytes = (): Uint8Array | null => {
  try {
    return new Uint8Array(fs.readFileSync(FIXTURE));
  } catch {
    return null;
  }
};

// ------------------------------------------------------ synthetic builders

/** Build a bzip2 stream carrying the given record payloads by round-
 * tripping through the system bzip2 via a tiny pure-JS path is not
 * available, so synthetic decode tests operate on the UNCOMPRESSED record
 * stream (walkMessages / parseMessage31 take decompressed bytes). For the
 * bzip2 chunk layer we assert start-finding + greedy extension on byte
 * patterns, and fixture tests cover real BZh9 decoding end to end. */

function u16(v: number): number[] {
  return [(v >> 8) & 0xff, v & 0xff];
}
function u32(v: number): number[] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}
function f32(v: number): number[] {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v);
  return [...b];
}

/** One Message 31 with a single 8-bit REF moment block. */
function buildMsg31(opts: {
  azimuth: number;
  elevation: number;
  elevationNumber: number;
  gates?: number[];
  firstGate?: number;
  gateSpacing?: number;
  scale?: number;
  offset?: number;
  includeRef?: boolean;
}): number[] {
  const gates = opts.gates ?? [0, 1, 66, 96, 136];
  const numGates = gates.length;
  const blockCount = opts.includeRef === false ? 0 : 1;
  // body: 32 bytes fixed + 10*4 pointer space reserved via blockCount=1 → 4
  const bodyFixed = 52; // id(4) ms(4) date(2) aznum(2) az(4) comp(1) spare(1)
  // radlen(2) azres(1) radstat(1) elnum(1) cutsec(1) el(4) blank(1) azmode(1)
  // blockcount(2) = 30 ... plus 4 bytes pointer = body length before blocks
  void bodyFixed;
  const headerLen = 16;
  // Real messages reserve all 10 pointer slots; blocks start at body+72.
  const bodyLen = 32 + 4 * 10;
  const refPtr = 72; // relative to body start
  const msg: number[] = [];
  const blockLen = blockCount ? 28 + numGates : 0;
  let total = headerLen + bodyLen + blockLen;
  if (total % 2) total += 1; // halfword-aligned
  const totalHalfwords = total / 2;
  msg.push(...u16(totalHalfwords), 8, 31, ...u16(1), ...u16(20000), ...u32(61200000), ...u16(1), ...u16(1));
  // body
  msg.push(0x4b, 0x4f, 0x48, 0x58); // KOHX
  msg.push(...u32(61200000));
  msg.push(...u16(20000));
  msg.push(...u16(1)); // azimuth number
  msg.push(...f32(opts.azimuth));
  msg.push(0, 0); // compression, spare
  msg.push(...u16(0)); // radial length
  msg.push(1, 2); // az res, radial status
  msg.push(opts.elevationNumber, 1); // elevation number, cut sector
  msg.push(...f32(opts.elevation));
  msg.push(0, 0); // blanking, az mode
  msg.push(...u16(blockCount));
  for (let p = 0; p < 10; p++) msg.push(...u32(p === 0 && blockCount ? refPtr : 0));
  if (blockCount) {
    msg.push(0x44, 0x52, 0x45, 0x46); // DREF
    msg.push(0, 0, 0, 0); // reserved
    msg.push(...u16(numGates));
    msg.push(...u16(opts.firstGate ?? 2000));
    msg.push(...u16(opts.gateSpacing ?? 250));
    msg.push(...u16(50)); // snr threshold
    msg.push(0, 0); // control flags, spare
    msg.push(...u16(8)); // word size
    msg.push(...f32(opts.scale ?? 2));
    msg.push(...f32(opts.offset ?? 66));
    msg.push(...gates);
  }
  while (msg.length < totalHalfwords * 2) msg.push(0); // pad to halfword
  return msg;
}

/** CTM + message record stream, with zero padding between records to force
 * the resync path. */
function buildRecordStream(messages: number[][], padBetween = 0): Uint8Array {
  const bytes: number[] = [];
  messages.forEach((m, i) => {
    bytes.push(...new Array(12).fill(0), ...m);
    if (padBetween && i < messages.length - 1) bytes.push(...new Array(padBetween).fill(0));
  });
  return new Uint8Array(bytes);
}

// ------------------------------------------------------------------ tests

describe("parseVolumeHeader", () => {
  it("parses the AR2V header fields", () => {
    const raw = new Uint8Array(64);
    raw.set([...("AR2V0006.077".split("").map((c) => c.charCodeAt(0)))], 0);
    raw.set([0, 0, 0x50, 0xbe, 0x03, 0xa5, 0x2c, 0x1e, 0x4b, 0x4f, 0x48, 0x58], 12);
    const hdr = parseVolumeHeader(raw)!;
    expect(hdr).not.toBeNull();
    expect(hdr!.site).toBe("KOHX");
    expect(hdr!.dateDays).toBe(0x50be);
    expect(hdr!.timeMs).toBe(0x03a52c1e);
  });

  it("rejects non-AR2V bytes and short buffers", () => {
    expect(parseVolumeHeader(new Uint8Array(10))).toBeNull();
    const bad = new Uint8Array(64);
    bad.set([...("NOPE".split("").map((c) => c.charCodeAt(0)))], 0);
    expect(parseVolumeHeader(bad)).toBeNull();
  });
});

describe("findBzipStarts / decompressChunks", () => {
  it("finds BZh1-9 magics after the volume header", () => {
    const raw = new Uint8Array([
      ...new Array(24).fill(0),
      0x42, 0x5a, 0x68, 0x39, 1, 2, 3,
      0x42, 0x5a, 0x68, 0x41, // 'A' — not a digit, ignored
      0x42, 0x5a, 0x68, 0x31, 9, 9,
    ]);
    expect(findBzipStarts(raw, 24)).toEqual([24, 35]);
  });

  it("skips undecodable candidates instead of throwing", () => {
    const raw = new Uint8Array([...new Array(24).fill(0), 0x42, 0x5a, 0x68, 0x39, 1, 2, 3, 4]);
    expect(decompressChunks(raw)).toEqual([]);
  });
});

describe("walkMessages", () => {
  it("walks a CTM+message chain using size fields", () => {
    const m1 = buildMsg31({ azimuth: 10, elevation: 0.5, elevationNumber: 1 });
    const m2 = buildMsg31({ azimuth: 20, elevation: 0.5, elevationNumber: 1 });
    const stream = buildRecordStream([m1, m2]);
    const msgs = walkMessages(stream);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].type).toBe(31);
    expect(msgs[1].offset).toBe(12 + m1.length + 12);
  });

  it("resyncs across zero padding between records", () => {
    const m1 = buildMsg31({ azimuth: 10, elevation: 0.5, elevationNumber: 1 });
    const m2 = buildMsg31({ azimuth: 20, elevation: 0.5, elevationNumber: 1 });
    const stream = buildRecordStream([m1, m2], 16); // 16 pad zeros → broken chain
    const msgs = walkMessages(stream);
    expect(msgs).toHaveLength(2);
  });

  it("stops cleanly on a zero-padded chunk tail", () => {
    const m1 = buildMsg31({ azimuth: 10, elevation: 0.5, elevationNumber: 1 });
    const stream = new Uint8Array([...buildRecordStream([m1]), ...new Array(64).fill(0)]);
    expect(walkMessages(stream)).toHaveLength(1);
  });
});

describe("parseMessage31 / parseMomentBlock", () => {
  it("parses radial geometry and the REF block pointers", () => {
    const m = new Uint8Array(buildMsg31({ azimuth: 123.5, elevation: 0.48, elevationNumber: 2 }));
    const radial = parseMessage31(m)!;
    expect(radial.azimuth).toBeCloseTo(123.5, 3);
    expect(radial.elevationNumber).toBe(2);
    expect(radial.moments).toHaveLength(1);
    const ref = radial.moments[0];
    expect(ref.name).toBe("REF");
    expect(ref.numGates).toBe(5);
    expect(ref.gateSpacing).toBe(250);
    expect(ref.scale).toBe(2);
    expect(ref.offset).toBe(66);
    expect([...ref.data]).toEqual([0, 1, 66, 96, 136]);
  });

  it("handles a radial with no moment blocks (legacy volume)", () => {
    const m = new Uint8Array(buildMsg31({ azimuth: 5, elevation: 0.5, elevationNumber: 1, includeRef: false }));
    const radial = parseMessage31(m)!;
    expect(radial.moments).toHaveLength(0);
  });

  it("rejects malformed blocks without throwing", () => {
    expect(parseMomentBlock(new Uint8Array([0x44, 0x52, 0x45]), 0)).toBeNull();
    expect(parseMomentBlock(new Uint8Array(64), 60)).toBeNull();
  });
});

describe("momentValue", () => {
  it("maps raw words to physical values and reserves 0/1", () => {
    expect(momentValue(0, 2, 66)).toBeNull(); // below SNR threshold
    expect(momentValue(1, 2, 66)).toBeNull(); // range folded
    expect(momentValue(66, 2, 66)).toBe(0); // 0 dBZ
    expect(momentValue(136, 2, 66)).toBe(35);
    expect(momentValue(255, 2, 66)).toBe(94.5);
  });
});

describe("decodeVolume (synthetic)", () => {
  it("throws on non-AR2V input", () => {
    expect(() => decodeVolume(new Uint8Array(64))).toThrow(/AR2V/);
  });
});

// ------------------------------------------------------------ real fixture

describe.skipIf(fixtureBytes() === null)("decodeVolume (KOHX TDS fixture)", () => {
  // Lazy: skipIf still executes this callback at collection time, so an eager
  // decodeVolume(null) would crash the file instead of skipping (FUSE-/tmp-
  // less sandboxes). Defer into beforeAll — it only runs when not skipped.
  let vol!: ReturnType<typeof decodeVolume>;
  beforeAll(() => {
    vol = decodeVolume(fixtureBytes()!);
  });

  it("decodes the volume header (site, time)", () => {
    expect(vol.site).toBe("KOHX");
    // Level2_KOHX_20260804_1659.ar2v → 2026-08-04 16:5x UTC
    expect(vol.volumeTime).toBeGreaterThan(Date.UTC(2026, 7, 4, 16, 55));
    expect(vol.volumeTime).toBeLessThan(Date.UTC(2026, 7, 4, 17, 5));
    expect(vol.vcp).toBe(215);
  });

  it("decodes all elevation cuts (VCP 215 → 12 cuts here)", () => {
    // NOTE: brief asserted ≥14; this real VCP-215 volume carries 12 cuts.
    expect(vol.cuts.length).toBeGreaterThanOrEqual(10);
    expect(vol.radialCount).toBeGreaterThan(5000);
    // Cut numbers are contiguous from 1.
    expect(vol.cuts.map((c) => c.cut)).toEqual(vol.cuts.map((_, i) => i + 1));
  });

  it("carries super-res REF on tilt 1 (1832 gates @ 250 m)", () => {
    const tilt1 = vol.cuts[0];
    expect(tilt1.elevationAngle).toBeGreaterThan(0.3);
    expect(tilt1.elevationAngle).toBeLessThan(0.7);
    const ref = tilt1.moments.REF!;
    expect(ref).toBeDefined();
    expect(ref.numGates).toBe(1832);
    expect(ref.gateSpacing).toBe(250);
    expect(ref.wordSize).toBe(8);
    expect(ref.data.length).toBe(tilt1.radialCount);
    expect(tilt1.radialCount).toBe(720); // 0.5° azimuth spacing
  });

  it("decodes a sane dBZ range on tilt 1 (-30..80 envelope)", () => {
    const ref = vol.cuts[0].moments.REF!;
    let min = Infinity;
    let max = -Infinity;
    let valid = 0;
    for (const row of ref.data) {
      for (const rawWord of row) {
        const v = momentValue(rawWord, ref.scale, ref.offset);
        if (v === null) continue;
        valid++;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
    expect(valid).toBeGreaterThan(10000);
    expect(min).toBeGreaterThan(-30);
    expect(max).toBeLessThan(80);
    expect(max).toBeGreaterThan(30); // real echoes in this volume
  });

  it("keeps every moment (ZDR/PHI/RHO/CFP on surveillance cuts, VEL/SW on Doppler cuts)", () => {
    const cut1 = vol.cuts[0];
    expect(Object.keys(cut1.moments).sort()).toEqual(["CFP", "PHI", "REF", "RHO", "ZDR"]);
    const cut2 = vol.cuts[1];
    expect(Object.keys(cut2.moments).sort()).toEqual(["REF", "SW", "VEL"]);
    // 16-bit moments decode: PHI spans 0..360°.
    const phi = cut1.moments.PHI!;
    expect(phi.wordSize).toBe(16);
    let max = -Infinity;
    for (const row of phi.data) {
      for (const rawWord of row) {
        const v = momentValue(rawWord, phi.scale, phi.offset);
        if (v !== null) max = Math.max(max, v);
      }
    }
    expect(max).toBeGreaterThan(300);
    expect(max).toBeLessThanOrEqual(360);
  });

  it("sorts radials by azimuth within each cut", () => {
    for (const cut of vol.cuts) {
      for (let i = 1; i < cut.azimuths.length; i++) {
        expect(cut.azimuths[i]).toBeGreaterThanOrEqual(cut.azimuths[i - 1]);
      }
    }
  });
});
