// Level-2 tile renderer — Web-mercator slippy tiles straight from decoded
// polar radar data (nearest-neighbor gate lookup), for EVERY product in the
// registry (products.ts): direct moments (REF/VEL/SW/ZDR/RHO/PHI) and
// derived moments (KDP from PHI via kdp.ts, SRV via srv.ts).
//
// Pipeline: output pixel → global mercator pixel → lon/lat → great-circle
// range/azimuth from the radar site → nearest radial (azimuth-sorted binary
// search with 360° wrap) + nearest gate → raw moment word → precomputed
// raw-word→RGBA palette LUT → sharp WebP tile (pngjs PNG as the fallback
// codec when native sharp cannot load — see encodeTile).
//
// Palette doctrine: product-specific NWS-standard stops (products.ts),
// smooth linear interpolation between them, and below-ramp values (plus
// below-threshold / out-of-coverage) fully TRANSPARENT — clear air must not
// smear (the IEM blue-smear complaint). Range-folded gates (raw word 1)
// paint the ICD dark-purple RF color for products whose table defines one
// (VEL/SW/ZDR), nodata otherwise. Per-tile pixel→gate index LUTs are cached
// in memory keyed by (site, cut, gridSignature, z, x, y) — the gridSignature
// (radialCount + gate geometry) is identical across volumes of the same
// site+VCP, so a 12-frame loop builds each tile LUT ONCE instead of 12×
// (volume stamps are deliberately NOT in the key); volume-immutable tiles
// are cached upstream of this by the route layer.

import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import { PNG } from "pngjs";
import { L2_DISC_RANGE_M, L2_DISC_SIZE, discPixelLat, discPixelLon, discQuad } from "../../src/lib/l2-disc";
import type { L2DiscQuad } from "../../src/lib/l2-disc";
import type { L2Cut, L2Volume } from "./decoder";
import { momentValue } from "./decoder";
import type { L2ProductId, L2ProductSpec, Rgba } from "./products";
import { L2_PRODUCTS, REF_STOPS, RF_RGBA, refColor } from "./products";
import { deriveKdpMoment } from "./kdp";
import { deriveSrvMoment } from "./srv";
import type { StormMotion } from "./srv";

export { REF_STOPS, refColor };

// ------------------------------------------------------------------ codec
// Tile codec: sharp (libvips) WebP — much faster encode than pngjs AND far
// smaller tiles. sharp is NATIVE, so it is never statically imported (that
// would choke the esbuild boot/worker bundles): it is require()'d lazily
// here, and any load failure flips to the pngjs PNG path forever after
// (logged once). This keeps the esbuild bundles unchanged and tests
// hermetic.

/** The slice of sharp's API the tile encoder uses (typed locally so no
 * static import of the native package exists anywhere). */
interface SharpLike {
  webp(opts: { quality: number; effort: number }): { toBuffer(): Promise<Buffer> };
}
type SharpFactory = (
  input: Uint8Array,
  opts: { raw: { width: number; height: number; channels: number } },
) => SharpLike;

let sharpFactory: SharpFactory | null = null;
try {
  const require = createRequire(import.meta.url);
  sharpFactory = require("sharp") as SharpFactory;
} catch (err) {
  console.info(
    "[l2] sharp unavailable, using pngjs fallback:",
    err instanceof Error ? err.message : String(err),
  );
}

/** Wire content-type of rendered tiles (routes.ts serves this verbatim). */
export const TILE_MIME = sharpFactory ? "image/webp" : "image/png";

// Cheap permanent perf signal: a rolling average of tile encode cost,
// logged every 64 encodes (per worker process).
let encodeCount = 0;
let encodeTotalMs = 0;

/** RGBA pixels → tile bytes via the active codec. */
async function encodeTile(px: Uint8Array, width: number = TILE_SIZE, height: number = TILE_SIZE): Promise<Buffer> {
  const t0 = performance.now();
  let out: Buffer;
  if (sharpFactory) {
    // effort 1: the low-effort setting — encode time matters more than the
    // last few percent of size on a zoom burst.
    out = await sharpFactory(px, {
      raw: { width, height, channels: 4 },
    })
      .webp({ quality: 80, effort: 1 })
      .toBuffer();
  } else {
    // pngjs fallback (only when native sharp failed to load). filterType 0 +
    // deflateLevel 3: measured 3× faster than the adaptive-filter default on
    // radar tiles AND smaller — radar's sharp hue steps filter poorly.
    const png = new PNG({ width, height });
    png.data = Buffer.from(px);
    out = PNG.sync.write(png, { deflateLevel: 3, filterType: 0 });
  }
  const dt = performance.now() - t0;
  encodeCount++;
  encodeTotalMs += dt;
  if (encodeCount % 64 === 0) {
    console.info(
      `[l2-perf] encode ${(encodeTotalMs / encodeCount).toFixed(2)}ms/tile avg over ${encodeCount} tiles (${sharpFactory ? "webp" : "png-fallback"})`,
    );
  }
  return out;
}

// ------------------------------------------------------------------ palette

/** Precomputed RGBA for every raw moment word (0-255 or 0-65535 for
 * 16-bit): raw 0 (below threshold) is transparent; raw 1 (range folded) is
 * the product's RF purple when its table defines one, transparent
 * otherwise; every other word runs through the product palette. */
export function buildMomentPaletteLut(
  moment: { scale: number; offset: number; wordSize: number },
  color: (v: number) => Rgba = refColor,
  rf = false,
): Uint8Array {
  const n = moment.wordSize === 16 ? 65536 : 256;
  const lut = new Uint8Array(n * 4);
  if (rf && n > 1) {
    lut[4] = RF_RGBA[0];
    lut[5] = RF_RGBA[1];
    lut[6] = RF_RGBA[2];
    lut[7] = RF_RGBA[3];
  }
  for (let raw = 2; raw < n; raw++) {
    const v = momentValue(raw, moment.scale, moment.offset);
    if (v === null) continue; // alpha stays 0
    const [r, g, b, a] = color(v);
    lut[raw * 4] = r;
    lut[raw * 4 + 1] = g;
    lut[raw * 4 + 2] = b;
    lut[raw * 4 + 3] = a;
  }
  return lut;
}

// ------------------------------------------------------------------ geodesy

const EARTH_R_M = 6_371_000;
const DEG = Math.PI / 180;

/** Great-circle range (m) and azimuth (deg true, 0=N) from the radar to a
 * lon/lat point. */
export function rangeAzimuth(
  siteLat: number,
  siteLon: number,
  lat: number,
  lon: number,
): { rangeM: number; azimuthDeg: number } {
  const φ1 = siteLat * DEG;
  const φ2 = lat * DEG;
  const dφ = (lat - siteLat) * DEG;
  const dλ = (lon - siteLon) * DEG;
  const a =
    Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
  const rangeM = 2 * EARTH_R_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const y = Math.sin(dλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ);
  const azimuthDeg = (Math.atan2(y, x) / DEG + 360) % 360;
  return { rangeM, azimuthDeg };
}

/** Slippy-tile global pixel → lon/lat. n = 2^z tiles per axis. */
export function globalPixelToLonLat(gx: number, gy: number, z: number): { lon: number; lat: number } {
  const n = 2 ** z;
  const lon = (gx / (256 * n)) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / (256 * n)))) / DEG;
  return { lon, lat };
}

// ------------------------------------------------------------------ LUTs

/** Max ground range we bother painting (NEXRAD REF nominal 300 km). Single
 * source of truth: src/lib/l2-disc.ts (the client derives the loop-frame
 * disc quad from the same cap). */
export const MAX_RANGE_M = L2_DISC_RANGE_M;

/** Nearest radial index for an azimuth, binary search on the sorted
 * ascending azimuth list with 360° wraparound. -1 when the cut is empty. */
export function nearestRadialIndex(azimuths: number[], az: number): number {
  const n = azimuths.length;
  if (n === 0) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (azimuths[mid] < az) lo = mid + 1;
    else hi = mid;
  }
  // Candidates: lo and lo-1 (circular neighbors).
  const i2 = lo % n;
  const i1 = (lo - 1 + n) % n;
  const d = (a: number, b: number) => {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
  };
  return d(azimuths[i1], az) <= d(azimuths[i2], az) ? i1 : i2;
}

/** Encode a (radial, gate) hit as radial*numGates + gate, or -1 for "no
 * data" (out of range / beyond gates). */
export function pixelGateIndex(
  siteLat: number,
  siteLon: number,
  lon: number,
  lat: number,
  cut: L2Cut,
  numGates: number,
  firstGate: number,
  gateSpacing: number,
): number {
  const { rangeM, azimuthDeg } = rangeAzimuth(siteLat, siteLon, lat, lon);
  if (rangeM > MAX_RANGE_M) return -1;
  const gate = Math.floor((rangeM - firstGate) / gateSpacing + 0.5);
  if (gate < 0 || gate >= numGates) return -1;
  const radial = nearestRadialIndex(cut.azimuths, azimuthDeg);
  if (radial < 0) return -1;
  return radial * numGates + gate;
}

const LUT_CACHE_CAP = 192; // × 256 KB ≈ 48 MB ceiling

export interface LutCache {
  get(key: string): Int32Array | undefined;
  set(key: string, lut: Int32Array): void;
  readonly size: number;
}

/** Tiny insertion-order LRU for pixel→gate LUTs. */
export function createLutCache(cap = LUT_CACHE_CAP): LutCache {
  const map = new Map<string, Int32Array>();
  return {
    get(key) {
      const hit = map.get(key);
      if (hit) {
        map.delete(key);
        map.set(key, hit);
      }
      return hit;
    },
    set(key, lut) {
      map.delete(key);
      map.set(key, lut);
      while (map.size > cap) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    },
    get size() {
      return map.size;
    },
  };
}

// ------------------------------------------------------------------ tiles

export const TILE_SIZE = 256;

export interface L2Renderer {
  /** Render one 256×256 tile for `product` at tilt `tilt` (1-based cut
   * number). Returns tile bytes (WebP, or PNG on the pngjs fallback — see
   * TILE_MIME); null when the tilt/moment is unavailable in this volume (or
   * the product was filtered out of the decode). */
  renderTile(product: L2ProductId, tilt: number, z: number, x: number, y: number): Promise<Buffer | null>;
  /** T2: render the single-image loop frame — one fixed-size (L2_DISC_SIZE²)
   * WebP covering the site's full max-range disc in web-mercator projection
   * over discQuad(site) (src/lib/l2-disc.ts; the client mounts it as a
   * MapLibre ImageSource over the quad corners and it aligns pixel-perfect).
   * Pixels beyond MAX_RANGE_M are transparent (same mask as tiles). Returns
   * null when the tilt/moment is unavailable. */
  renderDisc(product: L2ProductId, tilt: number): Promise<Buffer | null>;
  /** True when the cut carries everything this product needs. */
  productAvailable(product: L2ProductId, tilt: number): boolean;
  readonly cutCount: number;
}

export interface RendererOptions {
  lutCache?: LutCache;
  /** T2: separate cache for the disc-frame LUTs — same grid-signature
   * sharing as tile LUTs, but each entry is L2_DISC_SIZE² int32 (~16 MB),
   * so it is capped FAR lower (volume-store passes one shared per worker;
   * default here is a small private cache). */
  discLutCache?: LutCache;
  /** Cache key prefix — the SITE id (not the volume stamp): LUTs are shared
   * across volumes of the same site+VCP via the grid signature (below). */
  keyPrefix?: string;
  /** Storm motion for SRV; null/omitted → SRV renders raw velocity (the
   * honest fallback the status payload advertises). */
  motion?: StormMotion | null;
  /** Product registry override (tests). */
  products?: Record<L2ProductId, L2ProductSpec>;
}

interface FlatMoment {
  numGates: number;
  firstGate: number;
  gateSpacing: number;
  flat: Uint8Array | Uint16Array;
  palette: Uint8Array;
}

/** Build a renderer over a decoded volume positioned at its site. */
export function createRenderer(
  volume: L2Volume,
  site: { lon: number; lat: number },
  opts: RendererOptions = {},
): L2Renderer {
  const lutCache = opts.lutCache ?? createLutCache();
  // 2048² int32 ≈ 16 MB per entry — a private fallback must stay tiny; the
  // engine pool (volume-store.ts) passes a shared, explicitly capped one.
  const discLutCache = opts.discLutCache ?? createLutCache(4);
  const keyPrefix = opts.keyPrefix ?? volume.site;
  const products = opts.products ?? L2_PRODUCTS;
  const motion = opts.motion ?? null;

  /** Flatten a cut moment's per-radial rows into one radial-major array so
   * the LUT index (radial*numGates+gate) addresses it directly. Derived
   * products (KDP/SRV) build a quantized synthetic moment first. Cached per
   * (product, cut) — moment geometry differs between products, so the
   * pixel→gate LUT cache key carries the product too. */
  const flatCache = new Map<string, FlatMoment>();
  function flatten(cut: L2Cut, product: L2ProductId): FlatMoment | null {
    const key = `${product}|${cut.cut}`;
    const cached = flatCache.get(key);
    if (cached) return cached;
    const spec = products[product];
    let base: {
      scale: number;
      offset: number;
      wordSize: number;
      numGates: number;
      firstGate: number;
      gateSpacing: number;
      rows: Array<Uint8Array | Uint16Array>;
    } | null = null;
    if (spec.sourceMoment) {
      const m = cut.moments[spec.sourceMoment];
      if (m) base = { ...m, rows: m.data };
    } else if (product === "kdp") {
      const d = deriveKdpMoment(cut);
      if (d) {
        base = {
          scale: d.scale,
          offset: d.offset,
          wordSize: d.wordSize,
          numGates: d.numGates,
          firstGate: cut.moments.PHI?.firstGate ?? 0,
          gateSpacing: cut.moments.PHI?.gateSpacing ?? 0,
          rows: d.data,
        };
      }
    } else if (product === "srv") {
      const d = motion ? deriveSrvMoment(cut, motion) : null;
      const m = cut.moments.VEL;
      if (d) {
        base = {
          scale: d.scale,
          offset: d.offset,
          wordSize: d.wordSize,
          numGates: d.numGates,
          firstGate: m?.firstGate ?? 0,
          gateSpacing: m?.gateSpacing ?? 0,
          rows: d.data,
        };
      } else if (m) {
        // No storm motion → honest raw-velocity SRV (status advertises it).
        base = { ...m, rows: m.data };
      }
    }
    if (!base || base.gateSpacing <= 0) return null;
    const flat =
      base.wordSize === 16
        ? new Uint16Array(base.rows.length * base.numGates)
        : new Uint8Array(base.rows.length * base.numGates);
    base.rows.forEach((row, i) => flat.set(row as never, i * base!.numGates));
    const out: FlatMoment = {
      numGates: base.numGates,
      firstGate: base.firstGate,
      gateSpacing: base.gateSpacing,
      flat,
      palette: buildMomentPaletteLut(base, spec.color, spec.rf),
    };
    flatCache.set(key, out);
    return out;
  }

  /** Lazily-built constant tile for a fully transparent tile — every
   * out-of-coverage tile is byte-identical, so they all share one buffer
   * (encoded once). Callers treat the bytes as immutable. */
  let emptyBuf: Buffer | null = null;
  async function emptyTile(): Promise<Buffer> {
    if (!emptyBuf) {
      emptyBuf = await encodeTile(new Uint8Array(TILE_SIZE * TILE_SIZE * 4));
    }
    return emptyBuf;
  }

  /** Conservative whole-tile coverage reject: the minimum equirectangular
   * distance from the site to the tile's lon/lat rect, with a 10% margin
   * over the (sub-1%) approximation error at 300 km. True ⇒ every pixel is
   * beyond MAX_RANGE_M. */
  function tileBeyondRange(z: number, x: number, y: number): boolean {
    const n = 2 ** z;
    const lonW = ((x * TILE_SIZE) / (256 * n)) * 360 - 180;
    const lonE = (((x + 1) * TILE_SIZE) / (256 * n)) * 360 - 180;
    const latN = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * TILE_SIZE)) / (256 * n)))) / DEG;
    const latS = Math.atan(Math.sinh(Math.PI * (1 - (2 * ((y + 1) * TILE_SIZE)) / (256 * n)))) / DEG;
    let dLat = 0;
    if (site.lat > latN) dLat = site.lat - latN;
    else if (site.lat < latS) dLat = latS - site.lat;
    let dLon = 0;
    if (site.lon < lonW || site.lon > lonE) {
      // Circular (antimeridian-safe) distance to the nearer edge.
      const d = (a: number, b: number) => {
        const diff = Math.abs(a - b) % 360;
        return diff > 180 ? 360 - diff : diff;
      };
      dLon = Math.min(d(site.lon, lonW), d(site.lon, lonE));
    }
    const approxM = Math.hypot(dLat * DEG * EARTH_R_M, dLon * DEG * EARTH_R_M * Math.cos(site.lat * DEG));
    return approxM > MAX_RANGE_M * 1.1;
  }

  /** Pixel→gate LUT for one tile. Bit-identical to running pixelGateIndex
   * per pixel, but the trig that depends only on the tile row (latitude
   * terms) or only on the tile column (longitude terms) is hoisted into
   * 256-entry vectors — 65 536 haversines shrink to ~2×atan2+sqrt per pixel
   * (~4× faster LUT builds, the dominant cold-tile cost). Tiles wholly
   * outside the 300 km coverage short-circuit to an all--1 LUT. */
  function buildLut(cut: L2Cut, numGates: number, firstGate: number, gateSpacing: number, z: number, x: number, y: number): Int32Array {
    const lut = new Int32Array(TILE_SIZE * TILE_SIZE);
    if (tileBeyondRange(z, x, y)) {
      lut.fill(-1);
      return lut;
    }
    const n = 2 ** z;
    const φ1 = site.lat * DEG;
    const sinφ1 = Math.sin(φ1);
    const cosφ1 = Math.cos(φ1);
    // Per-column: longitude is linear in gx → dλ and its trig.
    const colSinDλ = new Float64Array(TILE_SIZE);
    const colCosDλ = new Float64Array(TILE_SIZE);
    const colSinHalfDλ2 = new Float64Array(TILE_SIZE);
    for (let px = 0; px < TILE_SIZE; px++) {
      const lon = ((x * TILE_SIZE + px) / (256 * n)) * 360 - 180;
      const dλ = (lon - site.lon) * DEG;
      colSinDλ[px] = Math.sin(dλ);
      colCosDλ[px] = Math.cos(dλ);
      const s = Math.sin(dλ / 2);
      colSinHalfDλ2[px] = s * s;
    }
    for (let py = 0; py < TILE_SIZE; py++) {
      const gy = y * TILE_SIZE + py;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / (256 * n)))) / DEG;
      const φ2 = lat * DEG;
      const sinφ2 = Math.sin(φ2);
      const cosφ2 = Math.cos(φ2);
      const sinHalfDφ = Math.sin((lat - site.lat) * DEG * 0.5);
      const sinHalfDφ2 = sinHalfDφ * sinHalfDφ;
      const rowBase = py * TILE_SIZE;
      for (let px = 0; px < TILE_SIZE; px++) {
        // Same math as rangeAzimuth(): haversine range + great-circle azimuth.
        const a = sinHalfDφ2 + cosφ1 * cosφ2 * colSinHalfDλ2[px];
        const rangeM = 2 * EARTH_R_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        if (rangeM > MAX_RANGE_M) {
          lut[rowBase + px] = -1;
          continue;
        }
        const gate = Math.floor((rangeM - firstGate) / gateSpacing + 0.5);
        if (gate < 0 || gate >= numGates) {
          lut[rowBase + px] = -1;
          continue;
        }
        const ay = colSinDλ[px] * cosφ2;
        const ax = cosφ1 * sinφ2 - sinφ1 * cosφ2 * colCosDλ[px];
        const azimuthDeg = (Math.atan2(ay, ax) / DEG + 360) % 360;
        const radial = nearestRadialIndex(cut.azimuths, azimuthDeg);
        lut[rowBase + px] = radial < 0 ? -1 : radial * numGates + gate;
      }
    }
    return lut;
  }

  // ------------------------------------------------------------ disc frame
  // T2: one full-coverage image instead of 256² tiles. Same geodesy as
  // buildLut, but the output grid is the disc quad in web-mercator
  // projection (src/lib/l2-disc.ts — the client maps the image over the
  // quad corners, which is exactly this linear-in-mercator mapping).

  /** Lazily-built constant fully transparent disc frame (out-of-coverage /
   * no echo everywhere) — byte-identical copies share one buffer. */
  let emptyDiscBuf: Buffer | null = null;
  async function emptyDisc(): Promise<Buffer> {
    if (!emptyDiscBuf) {
      emptyDiscBuf = await encodeTile(new Uint8Array(L2_DISC_SIZE * L2_DISC_SIZE * 4), L2_DISC_SIZE, L2_DISC_SIZE);
    }
    return emptyDiscBuf;
  }

  /** Pixel→gate LUT for the disc frame. Structure mirrors buildLut (per-
   * column longitude trig + per-row latitude trig hoisted out of the inner
   * loop); the row latitude comes from the mercator-linear mapping so the
   * image is a true web-mercator render of the quad. */
  function buildDiscLut(
    cut: L2Cut,
    numGates: number,
    firstGate: number,
    gateSpacing: number,
    quad: L2DiscQuad,
  ): Int32Array {
    const size = L2_DISC_SIZE;
    const lut = new Int32Array(size * size);
    const φ1 = site.lat * DEG;
    const sinφ1 = Math.sin(φ1);
    const cosφ1 = Math.cos(φ1);
    const colSinDλ = new Float64Array(size);
    const colCosDλ = new Float64Array(size);
    const colSinHalfDλ2 = new Float64Array(size);
    for (let px = 0; px < size; px++) {
      const dλ = (discPixelLon(quad, px, size) - site.lon) * DEG;
      colSinDλ[px] = Math.sin(dλ);
      colCosDλ[px] = Math.cos(dλ);
      const s = Math.sin(dλ / 2);
      colSinHalfDλ2[px] = s * s;
    }
    for (let py = 0; py < size; py++) {
      const lat = discPixelLat(quad, py, size);
      const φ2 = lat * DEG;
      const sinφ2 = Math.sin(φ2);
      const cosφ2 = Math.cos(φ2);
      const sinHalfDφ = Math.sin((lat - site.lat) * DEG * 0.5);
      const sinHalfDφ2 = sinHalfDφ * sinHalfDφ;
      const rowBase = py * size;
      for (let px = 0; px < size; px++) {
        const a = sinHalfDφ2 + cosφ1 * cosφ2 * colSinHalfDλ2[px];
        const rangeM = 2 * EARTH_R_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        if (rangeM > MAX_RANGE_M) {
          lut[rowBase + px] = -1; // transparent beyond the disc
          continue;
        }
        const gate = Math.floor((rangeM - firstGate) / gateSpacing + 0.5);
        if (gate < 0 || gate >= numGates) {
          lut[rowBase + px] = -1;
          continue;
        }
        const ay = colSinDλ[px] * cosφ2;
        const ax = cosφ1 * sinφ2 - sinφ1 * cosφ2 * colCosDλ[px];
        const azimuthDeg = (Math.atan2(ay, ax) / DEG + 360) % 360;
        const radial = nearestRadialIndex(cut.azimuths, azimuthDeg);
        lut[rowBase + px] = radial < 0 ? -1 : radial * numGates + gate;
      }
    }
    return lut;
  }

  return {
    get cutCount() {
      return volume.cuts.length;
    },
    productAvailable(product, tilt) {
      const cut = volume.cuts.find((c) => c.cut === tilt);
      if (!cut) return false;
      const spec = products[product];
      return spec.moments.every((m) => cut.moments[m] != null);
    },
    async renderTile(product, tilt, z, x, y) {
      const cut = volume.cuts.find((c) => c.cut === tilt);
      if (!cut) return null;
      const target = flatten(cut, product);
      if (!target) return null;
      const { flat, palette } = target;

      // Grid signature: everything the LUT depends on EXCEPT the volume
      // stamp — radial layout + gate geometry of this (cut, product). Two
      // volumes of the same site+VCP produce the same signature, so loop
      // frames share one LUT; two products with identical gate geometry
      // (e.g. VEL/SRV) share one too.
      const gridSig = `${cut.radialCount}:${target.numGates}:${target.firstGate}:${target.gateSpacing}`;
      const key = `${keyPrefix}|${cut.cut}|${gridSig}|${z}/${x}/${y}`;
      let lut = lutCache.get(key);
      if (!lut) {
        lut = buildLut(cut, target.numGates, target.firstGate, target.gateSpacing, z, x, y);
        lutCache.set(key, lut);
      }

      const px = new Uint8Array(TILE_SIZE * TILE_SIZE * 4);
      let painted = 0;
      for (let i = 0; i < lut.length; i++) {
        const gi = lut[i];
        if (gi < 0 || gi >= flat.length) continue; // transparent
        const raw = flat[gi];
        const p4 = raw * 4;
        const o = i * 4;
        px[o] = palette[p4];
        px[o + 1] = palette[p4 + 1];
        px[o + 2] = palette[p4 + 2];
        px[o + 3] = palette[p4 + 3];
        painted++;
      }
      // Fully transparent (out of coverage / no echo): one shared constant
      // tile.
      if (painted === 0) return emptyTile();
      return encodeTile(px);
    },
    async renderDisc(product, tilt) {
      const cut = volume.cuts.find((c) => c.cut === tilt);
      if (!cut) return null;
      const target = flatten(cut, product);
      if (!target) return null;
      const { flat, palette } = target;

      // Grid-signature keying identical to tile LUTs: every volume of the
      // same site+VCP (the whole loop) shares ONE disc LUT per (cut,
      // geometry) — a 12-frame loop pays the ~4 M-pixel build once.
      const gridSig = `${cut.radialCount}:${target.numGates}:${target.firstGate}:${target.gateSpacing}`;
      const key = `${keyPrefix}|${cut.cut}|${gridSig}|disc${L2_DISC_SIZE}`;
      let lut = discLutCache.get(key);
      if (!lut) {
        lut = buildDiscLut(cut, target.numGates, target.firstGate, target.gateSpacing, discQuad(site.lat, site.lon, MAX_RANGE_M));
        discLutCache.set(key, lut);
      }

      const size = L2_DISC_SIZE;
      const px = new Uint8Array(size * size * 4);
      let painted = 0;
      for (let i = 0; i < lut.length; i++) {
        const gi = lut[i];
        if (gi < 0 || gi >= flat.length) continue; // transparent
        const raw = flat[gi];
        const p4 = raw * 4;
        const o = i * 4;
        px[o] = palette[p4];
        px[o + 1] = palette[p4 + 1];
        px[o + 2] = palette[p4 + 2];
        px[o + 3] = palette[p4 + 3];
        painted++;
      }
      if (painted === 0) return emptyDisc();
      return encodeTile(px, size, size);
    },
  };
}
