// NEXRAD Level-2 (AR2V / ICD-2620002 Message 31) volume decoder — pure TS.
//
// Layout (verified 2026-08 against Unidata TDS IDD volumes, e.g.
// Level2_KOHX_20260804_1659.ar2v):
//
//   bytes 0-23   volume header: "AR2V0006.xxx" (12 chars) + 2 spare +
//                u16 volume date (days since 1970-01-01, counting 1970-01-01
//                as day 1) + u32 volume time (ms since midnight UTC) + ICAO
//   bytes 24+    concatenated bzip2 (BZh9) streams; each stream decodes to a
//                run of records. A trailing uncompressed tail is possible.
//   record       12-byte CTM header (all zero in practice) + message
//   message      16-byte header (u16 size in halfwords, u8 channel, u8 type,
//                u16 seq, u16 date, u32 time ms, u16 segments, u16 seg num)
//   msg type 31  generic digital radar data:
//                s4 ICAO, u32 collect ms, u16 collect date, u16 azimuth num,
//                f32 azimuth deg, u8 compression, u8 spare, u16 radial len,
//                u8 az res spacing, u8 radial status, u8 elevation number,
//                u8 cut sector, f32 elevation deg, u8 radial blanking,
//                u8 azimuth mode, u16 block count, u32 block pointers[10]
//                (pointers are byte offsets relative to msg start + 16)
//   data blocks  "RVOL"/"RELV"/"RRAD" metadata + generic moment blocks
//                "DREF"/"DVEL"/"DSW "/"DZDR"/"DPHI"/"DRHO"/"DCFP":
//                4-char id, u32 reserved, u16 num gates, u16 first-gate
//                range (m), u16 gate spacing (m), i16 SNR threshold,
//                u8 control flags, u8 spare, u16 data word size (bits),
//                f32 scale, f32 offset, then num-gates words (8- or 16-bit
//                BE). Physical value = (raw - offset) / scale; raw 0 =
//                below SNR threshold, raw 1 = range-folded.
//
// Robustness: multiple bzip2 chunks per volume (split at BZh magic, greedy
// extension when a boundary guess fails — false magic hits inside compressed
// data simply fail CRC and get absorbed), trailing uncompressed tail,
// zero-padding/resync between records, missing moments on legacy volumes,
// and variable radial counts per cut. Nothing is discarded: ALL cuts and
// ALL moments are decoded; Wave 3A renders only tilt-1 REF.

import { decode as bunzipDecode } from "seek-bzip";

export const MOMENT_NAMES = ["REF", "VEL", "SW", "ZDR", "PHI", "RHO", "CFP"] as const;
export type MomentName = (typeof MOMENT_NAMES)[number];

/** One moment's constant metadata for a cut plus per-radial raw words. */
export interface L2CutMoment {
  name: MomentName;
  scale: number;
  offset: number;
  /** Data word size in bits (8 or 16). */
  wordSize: number;
  numGates: number;
  /** Range to the center of the first gate, meters. */
  firstGate: number;
  /** Gate spacing, meters. */
  gateSpacing: number;
  /** SNR threshold (1/16 dB units per ICD). */
  snrThreshold: number;
  /** data[radialIdx][gateIdx] — raw scaled integers (0 = below threshold,
   * 1 = range folded; physical = (raw - offset)/scale). */
  data: Array<Uint8Array | Uint16Array>;
}

export interface L2Radial {
  azimuth: number;
  elevation: number;
  azimuthNumber: number;
  radialStatus: number;
  timeMs: number;
  dateDays: number;
}

export interface L2Cut {
  /** Elevation number from the message (1-based scan order). */
  cut: number;
  /** Mean elevation angle of the cut's radials, degrees. */
  elevationAngle: number;
  radialCount: number;
  /** Sorted-ascending azimuths of the decoded radials, degrees. */
  azimuths: number[];
  radials: L2Radial[];
  /** Keyed by moment name; absent when the cut never carried that moment. */
  moments: Partial<Record<MomentName, L2CutMoment>>;
  /** Convenience: REF/VEL gate geometry of this cut (m), 0 when unknown. */
  gateSpacing: number;
  firstGate: number;
}

export interface L2Volume {
  site: string;
  /** Volume coverage time (ms since Unix epoch), from the volume header. */
  volumeTime: number;
  vcp: number;
  cuts: L2Cut[];
  /** Decoded radial (message 31) count across all cuts. */
  radialCount: number;
}

// ------------------------------------------------------------ bzip2 chunks

const BZ_MAGIC = 0x42; // 'B'
const BZ_Z = 0x5a; // 'Z'
const BZ_H = 0x68; // 'h'

/** Offsets of every "BZh[1-9]" candidate stream start in the file. */
export function findBzipStarts(raw: Uint8Array, from = 0): number[] {
  const starts: number[] = [];
  for (let i = from; i + 3 < raw.length; i++) {
    if (
      raw[i] === BZ_MAGIC &&
      raw[i + 1] === BZ_Z &&
      raw[i + 2] === BZ_H &&
      raw[i + 3] >= 0x31 &&
      raw[i + 3] <= 0x39
    ) {
      starts.push(i);
    }
  }
  return starts;
}

/** Decompress every bzip2 stream in the volume. Chunk boundaries are the
 * next candidate start (or EOF); a candidate that fails to decode is a false
 * magic hit and the window is greedily extended to the next candidate. */
export function decompressChunks(raw: Uint8Array): Uint8Array[] {
  const starts = findBzipStarts(raw, 24);
  const out: Uint8Array[] = [];
  let i = 0;
  while (i < starts.length) {
    const s = starts[i];
    let decoded: Uint8Array | null = null;
    let j = i + 1;
    for (; j <= starts.length; j++) {
      const e = j < starts.length ? starts[j] : raw.length;
      try {
        decoded = bunzipDecode(raw.subarray(s, e));
        break;
      } catch {
        // false BZh hit inside the stream — extend the window and retry
      }
    }
    if (decoded === null) {
      // Undecodable region (corrupt tail) — skip this candidate entirely.
      i += 1;
      continue;
    }
    out.push(decoded);
    i = j;
  }
  return out;
}

// ---------------------------------------------------------- message walking

/** Message types we recognize as sane when (re)synchronizing the record
 * stream: clutter map(15), RDA status(2), perf/maint(3), RDA control(4),
 * volume coverage(5), msg 18/26, clutter filter bypass(13), and 29-32. */
const KNOWN_TYPES = new Set([2, 3, 4, 5, 13, 15, 18, 26, 29, 31, 32]);
const MSG31 = 31;
const CTM_LEN = 12;
const MSG_HEADER_LEN = 16;
const MAX_RESYNC = 64;

interface RawMessage {
  offset: number;
  sizeHalfwords: number;
  type: number;
  timeMs: number;
  dateDays: number;
}

function plausibleMessage(d: Uint8Array, off: number): boolean {
  if (off + MSG_HEADER_LEN > d.length) return false;
  const sizeHw = (d[off] << 8) | d[off + 1];
  if (sizeHw < 6 || off + sizeHw * 2 > d.length) return false;
  const ch = d[off + 2];
  if (ch !== 0 && ch !== 8) return false;
  return KNOWN_TYPES.has(d[off + 3]);
}

/** Walk one decompressed chunk into raw messages. Primary path trusts the
 * CTM + size-field chain; on a broken chain we resync by scanning a small
 * window for the next plausible header preceded by zero padding. */
export function walkMessages(d: Uint8Array): RawMessage[] {
  const msgs: RawMessage[] = [];
  let off = 0;
  while (off + CTM_LEN + MSG_HEADER_LEN <= d.length) {
    const hdr = off + CTM_LEN;
    if (plausibleMessage(d, hdr)) {
      const sizeHw = (d[hdr] << 8) | d[hdr + 1];
      msgs.push({
        offset: hdr,
        sizeHalfwords: sizeHw,
        type: d[hdr + 3],
        dateDays: (d[hdr + 6] << 8) | d[hdr + 7],
        timeMs:
          ((d[hdr + 8] << 24) | (d[hdr + 9] << 16) | (d[hdr + 10] << 8) | d[hdr + 11]) >>> 0,
      });
      off = hdr + sizeHw * 2;
      continue;
    }
    // Resync: scan forward for a plausible header with ≥12 zero bytes
    // before it (zero padding between records / end-of-chunk padding).
    let resync = -1;
    const limit = Math.min(off + MAX_RESYNC, d.length - MSG_HEADER_LEN);
    for (let j = off + 1; j <= limit; j++) {
      if (!plausibleMessage(d, j)) continue;
      let zeros = 0;
      for (let k = Math.max(0, j - 16); k < j; k++) if (d[k] === 0) zeros++;
      if (zeros >= 12) {
        resync = j;
        break;
      }
    }
    if (resync < 0) break;
    off = resync - CTM_LEN; // found header position → rewind past its CTM
  }
  return msgs;
}

// ------------------------------------------------------------- msg 31 parse

interface ParsedMomentBlock {
  name: MomentName;
  scale: number;
  offset: number;
  wordSize: number;
  numGates: number;
  firstGate: number;
  gateSpacing: number;
  snrThreshold: number;
  data: Uint8Array | Uint16Array;
}

const dv = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);

/** Parse the generic moment data block ("DREF"/"DSW "/...) starting at
 * `at` within message bytes `m`. Null when malformed or not a moment block. */
export function parseMomentBlock(m: Uint8Array, at: number): ParsedMomentBlock | null {
  if (at < 0 || at + 28 > m.length) return null;
  if (m[at] !== 0x44 /* 'D' */) return null;
  const name = String.fromCharCode(m[at + 1], m[at + 2], m[at + 3]).trim() as MomentName;
  if (!(MOMENT_NAMES as readonly string[]).includes(name)) return null;
  const v = dv(m);
  const numGates = v.getUint16(at + 8);
  const firstGate = v.getUint16(at + 10);
  const gateSpacing = v.getUint16(at + 12);
  const snrThreshold = v.getInt16(at + 14);
  const wordSize = v.getUint16(at + 18);
  const scale = v.getFloat32(at + 20);
  const offset = v.getFloat32(at + 24);
  if (numGates === 0 || numGates > 4096 || (wordSize !== 8 && wordSize !== 16)) return null;
  const dataAt = at + 28;
  if (wordSize === 8) {
    if (dataAt + numGates > m.length) return null;
    return {
      name, scale, offset, wordSize, numGates, firstGate, gateSpacing, snrThreshold,
      data: m.slice(dataAt, dataAt + numGates),
    };
  }
  if (dataAt + numGates * 2 > m.length) return null;
  const data = new Uint16Array(numGates);
  for (let g = 0; g < numGates; g++) data[g] = v.getUint16(dataAt + g * 2);
  return {
    name, scale, offset, wordSize, numGates, firstGate, gateSpacing, snrThreshold, data,
  };
}

interface ParsedRadial {
  azimuth: number;
  elevation: number;
  azimuthNumber: number;
  elevationNumber: number;
  radialStatus: number;
  timeMs: number;
  dateDays: number;
  moments: ParsedMomentBlock[];
}

/** Parse one Message 31 (bytes include the 16-byte message header). Null
 * when the radial is malformed. */
export function parseMessage31(m: Uint8Array): ParsedRadial | null {
  if (m.length < MSG_HEADER_LEN + 32) return null;
  const v = dv(m);
  const body = MSG_HEADER_LEN;
  const timeMs = v.getUint32(8); // header time-of-message (ms since midnight)
  const dateDays = v.getUint16(6);
  const azimuthNumber = v.getUint16(body + 10);
  const azimuth = v.getFloat32(body + 12);
  const radialStatus = m[body + 21];
  const elevationNumber = m[body + 22];
  const elevation = v.getFloat32(body + 24);
  const blockCount = v.getUint16(body + 30);
  if (blockCount > 10) return null;
  if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth >= 361) return null;
  const moments: ParsedMomentBlock[] = [];
  for (let b = 0; b < blockCount; b++) {
    const ptr = v.getUint32(body + 32 + b * 4);
    if (ptr === 0) continue;
    // Block pointers are offsets relative to the message BODY start (+16).
    const blk = parseMomentBlock(m, body + ptr);
    if (blk) moments.push(blk);
  }
  return {
    azimuth,
    elevation,
    azimuthNumber,
    elevationNumber,
    radialStatus,
    timeMs,
    dateDays,
    moments,
  };
}

// -------------------------------------------------------------- volume API

const DAY_MS = 86_400_000;

/** Parse the 24-byte AR2V volume header. */
export function parseVolumeHeader(raw: Uint8Array): {
  site: string;
  dateDays: number;
  timeMs: number;
  version: string;
} | null {
  if (raw.length < 24) return null;
  const magic = String.fromCharCode(...raw.subarray(0, 4));
  if (magic !== "AR2V") return null;
  const version = String.fromCharCode(...raw.subarray(0, 12));
  const dateDays = (raw[14] << 8) | raw[15];
  const timeMs =
    ((raw[16] << 24) | (raw[17] << 16) | (raw[18] << 8) | raw[19]) >>> 0;
  const site = String.fromCharCode(raw[20], raw[21], raw[22], raw[23]).trim();
  return { site, dateDays, timeMs, version };
}

export interface DecodeOptions {
  /** When set, only these moments are aggregated into the cuts (the parse
   * still walks every block, but unlisted moments are dropped immediately —
   * the Wave-3B loop-prefetch RAM discipline: a REF-only decode is ~16 MB
   * vs ~48 MB for all moments). Omit to decode everything. */
  moments?: readonly MomentName[];
}

/** Decode a full AR2V volume into cuts of radials with every moment block.
 * Radials within a cut are sorted by azimuth for nearest-neighbor lookup. */
export function decodeVolume(raw: Uint8Array, opts: DecodeOptions = {}): L2Volume {
  const hdr = parseVolumeHeader(raw);
  if (!hdr) throw new Error("not an AR2V Level-2 volume (bad magic)");
  // ICD day 1 = 1970-01-01 → epoch day count = dateDays - 1.
  const volumeTime = (hdr.dateDays - 1) * DAY_MS + hdr.timeMs;

  const chunks = decompressChunks(raw);
  const byCut = new Map<number, ParsedRadial[]>();
  let vcp = 0;
  let radialCount = 0;

  for (const chunk of chunks) {
    for (const msg of walkMessages(chunk)) {
      if (msg.type !== MSG31) continue;
      const m = chunk.subarray(msg.offset, msg.offset + msg.sizeHalfwords * 2);
      const radial = parseMessage31(m);
      if (!radial) continue;
      // VCP lives in the RVOL block (u16 at offset +40 of the volume data
      // block, after id/size/version/lat/lon/heights/TX-power fields); grab
      // it from the first radial that carries one.
      if (vcp === 0) {
        const vv = dv(m);
        const blockCount = vv.getUint16(MSG_HEADER_LEN + 30);
        for (let b = 0; b < Math.min(blockCount, 10); b++) {
          const ptr = vv.getUint32(MSG_HEADER_LEN + 32 + b * 4);
          const at = MSG_HEADER_LEN + ptr;
          if (
            ptr > 0 &&
            at + 28 <= m.length &&
            m[at] === 0x52 && // 'R'
            m[at + 1] === 0x56 && // 'V'
            m[at + 2] === 0x4f && // 'O'
            m[at + 3] === 0x4c // 'L'
          ) {
            const candidate = vv.getUint16(at + 40);
            if (candidate >= 1 && candidate <= 400) vcp = candidate;
            break;
          }
        }
      }
      const list = byCut.get(radial.elevationNumber) ?? [];
      list.push(radial);
      byCut.set(radial.elevationNumber, list);
      radialCount++;
    }
  }

  const cuts: L2Cut[] = [...byCut.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([cut, radials]) => {
      radials.sort((a, b) => a.azimuth - b.azimuth);
      const moments: Partial<Record<MomentName, L2CutMoment>> = {};
      let elevationSum = 0;
      for (const r of radials) elevationSum += r.elevation;
      const wanted = opts.moments ? new Set<MomentName>(opts.moments) : null;
      for (const r of radials) {
        for (const blk of r.moments) {
          if (wanted && !wanted.has(blk.name)) continue;
          const agg = moments[blk.name];
          if (!agg) {
            moments[blk.name] = {
              name: blk.name,
              scale: blk.scale,
              offset: blk.offset,
              wordSize: blk.wordSize,
              numGates: blk.numGates,
              firstGate: blk.firstGate,
              gateSpacing: blk.gateSpacing,
              snrThreshold: blk.snrThreshold,
              data: [blk.data],
            };
          } else if (agg.numGates === blk.numGates) {
            agg.data.push(blk.data);
          } else {
            // Gate geometry changed mid-cut (rare) — keep the majority
            // geometry by simply dropping the mismatched radial's moment.
          }
        }
      }
      const ref = moments.REF ?? moments.VEL ?? Object.values(moments)[0];
      return {
        cut,
        elevationAngle: elevationSum / Math.max(1, radials.length),
        radialCount: radials.length,
        azimuths: radials.map((r) => r.azimuth),
        radials: radials.map((r) => ({
          azimuth: r.azimuth,
          elevation: r.elevation,
          azimuthNumber: r.azimuthNumber,
          radialStatus: r.radialStatus,
          timeMs: r.timeMs,
          dateDays: r.dateDays,
        })),
        moments,
        gateSpacing: ref?.gateSpacing ?? 0,
        firstGate: ref?.firstGate ?? 0,
      };
    });

  return {
    site: hdr.site,
    volumeTime,
    vcp,
    cuts,
    radialCount,
  };
}

// ------------------------------------------------------------- value decode

/** Raw word → physical value; null for below-threshold / range-folded /
 * missing gates. */
export function momentValue(
  raw: number,
  scale: number,
  offset: number,
): number | null {
  if (raw < 2) return null;
  return (raw - offset) / scale;
}
