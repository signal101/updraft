// Updraft Level-2 engine client helpers (Wave 3B) — single-site radar runs
// ENTIRELY on our engine (/api/l2): every product (reflectivity, velocity,
// storm-relative velocity, spectrum width, CC, ZDR, KDP), every decoded
// elevation cut as a tilt, and REAL site loops (the last 12 TDS archive
// volumes). The server answers 202 while a cold volume downloads, and
// MapLibre treats non-200 as tile errors, so the raster source is GATED on
// /status: poll until state=ready, then mount L2 tiles. IEM site tiles
// survive ONLY as the honest fallback when the engine errors (and only for
// products with an IEM analog — ref/vel/srv).

export type L2EngineState = 'idle' | 'downloading' | 'ready' | 'error';

export const L2_PRODUCT_IDS = ['ref', 'vel', 'srv', 'sw', 'cc', 'zdr', 'kdp'] as const;
export type L2ProductId = (typeof L2_PRODUCT_IDS)[number];

export interface L2CutInfo {
  cut: number;
  elevation: number;
  gateSpacing: number;
  radialCount: number;
}

export interface L2Status {
  site: string;
  state: 'downloading' | 'ready' | 'error';
  downloading: boolean;
  /** Volume filename on TDS. */
  volume: string | null;
  /** Volume coverage time ISO. */
  time: string | null;
  /** Decoded cuts of the latest volume (tilt selector metadata). */
  cuts: L2CutInfo[] | null;
  /** Cut numbers available per product on the latest volume. */
  products: Partial<Record<L2ProductId, number[]>> | null;
  radials: number | null;
  /** SRV storm motion in use; null → SRV is raw velocity (honest chip). */
  srv: { motion: { dir: number; spdKt: number } | null } | null;
  error: string | null;
}

export interface L2Frame {
  vol: string;
  time: string;
  ready: boolean;
}

export interface L2FramesResponse {
  site: string;
  cap: number;
  frames: L2Frame[];
}

/** Status endpoint for a site. */
export function l2StatusUrl(site: string): string {
  return `/api/l2/${site.toUpperCase()}/status`;
}

/** Frame-list endpoint for the site loop. */
export function l2FramesUrl(site: string, product: L2ProductId = 'ref'): string {
  return `/api/l2/${site.toUpperCase()}/frames?product=${product}`;
}

/** Raster tile template for the engine: any product, any cut, optional
 * pinned loop volume. */
export function l2TileTemplate(site: string, product: L2ProductId = 'ref', tilt = 1, vol?: string): string {
  const base = `/api/l2/${site.toUpperCase()}/${product}/${tilt}/{z}/{x}/{y}.png`;
  return vol ? `${base}?vol=${vol}` : base;
}

/** Engine max zoom (server clamps z 3-10). */
export const L2_MAX_ZOOM = 10;
export const L2_MIN_ZOOM = 3;

/** Poll cadence while waiting for a cold volume. */
export const L2_STATUS_POLL_MS = 5_000;
/** Ready-state refresh cadence (picks up volume swaps every ~5 min). */
export const L2_STATUS_REFRESH_MS = 60_000;
/** Loop frame-list refresh cadence (archive prefetch lands progressively). */
export const L2_FRAMES_REFRESH_MS = 20_000;

/** Parse + validate a /status payload. Null when malformed. */
export function parseL2Status(json: unknown): L2Status | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as Record<string, unknown>;
  if (typeof j.site !== 'string') return null;
  if (j.state !== 'downloading' && j.state !== 'ready' && j.state !== 'error') return null;
  let cuts: L2CutInfo[] | null = null;
  if (Array.isArray(j.cuts)) {
    cuts = [];
    for (const c of j.cuts) {
      if (!c || typeof c !== 'object') return null;
      const cc = c as Record<string, unknown>;
      if (typeof cc.cut !== 'number' || typeof cc.elevation !== 'number') return null;
      cuts.push({
        cut: cc.cut,
        elevation: cc.elevation,
        gateSpacing: typeof cc.gateSpacing === 'number' ? cc.gateSpacing : 0,
        radialCount: typeof cc.radialCount === 'number' ? cc.radialCount : 0,
      });
    }
  }
  let products: L2Status['products'] = null;
  if (j.products && typeof j.products === 'object') {
    products = {};
    for (const [k, v] of Object.entries(j.products as Record<string, unknown>)) {
      if (Array.isArray(v) && v.every((x) => typeof x === 'number')) {
        products[k as L2ProductId] = v as number[];
      }
    }
  }
  let srv: L2Status['srv'] = null;
  if (j.srv && typeof j.srv === 'object') {
    const s = j.srv as Record<string, unknown>;
    const m = s.motion as Record<string, unknown> | null;
    srv = {
      motion:
        m && typeof m.dir === 'number' && typeof m.spdKt === 'number'
          ? { dir: m.dir, spdKt: m.spdKt }
          : null,
    };
  }
  return {
    site: j.site,
    state: j.state,
    downloading: j.downloading === true,
    volume: typeof j.volume === 'string' ? j.volume : null,
    time: typeof j.time === 'string' ? j.time : null,
    cuts,
    products,
    radials: typeof j.radials === 'number' ? j.radials : null,
    srv,
    error: typeof j.error === 'string' ? j.error : null,
  };
}

/** Parse + validate a /frames payload. Null when malformed. */
export function parseL2Frames(json: unknown): L2FramesResponse | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as Record<string, unknown>;
  if (typeof j.site !== 'string' || !Array.isArray(j.frames)) return null;
  const frames: L2Frame[] = [];
  for (const f of j.frames) {
    if (!f || typeof f !== 'object') return null;
    const ff = f as Record<string, unknown>;
    if (typeof ff.vol !== 'string' || typeof ff.time !== 'string') return null;
    frames.push({ vol: ff.vol, time: ff.time, ready: ff.ready === true });
  }
  return { site: j.site, cap: typeof j.cap === 'number' ? j.cap : frames.length, frames };
}

/** Cut metadata for one tilt number, for chip labels. */
export function cutByNumber(status: L2Status | null, tilt: number): L2CutInfo | null {
  return status?.cuts?.find((c) => c.cut === tilt) ?? null;
}

// ------------------------------------------------- tilt selector (split-cut VCP)
// Split-cut VCPs scan the SAME elevation angle twice: the surveillance cut
// (REF/ZDR/CC/KDP/PHI) and the Doppler cut (VEL/SRV/SW). Rendering one TILT
// button per cut produced duplicate angles ("0.5° 0.5° 0.9° 0.9°…"), and
// picking the surveillance cut with a velocity product 404'd every tile.
// The selector therefore shows ONE button per unique elevation angle, and
// the button maps to the cut that carries the ACTIVE product.

/** Angle bucket key — matches the elevationLabel precision (0.1°). */
export function angleKey(deg: number): string {
  return deg.toFixed(1);
}

/** One TILT button: a unique elevation angle + the cut to request for the
 * active product. */
export interface L2TiltAngle {
  /** Rounded elevation angle, degrees. */
  angle: number;
  /** Cut number that carries the active product at this angle. */
  cut: number;
}

/** The cut to use for `angle` + `product`: among the cuts scanned at that
 * elevation, the lowest-numbered one carrying the product (split-cut: the
 * Doppler cut for vel/srv/sw, the surveillance cut for ref/zdr/cc/kdp; high
 * angles carry everything → the lower cut wins). Null when no cut scans
 * that angle. */
export function cutForAngleProduct(
  cuts: L2CutInfo[],
  products: Partial<Record<L2ProductId, number[]>> | null,
  angle: number,
  product: L2ProductId,
): number | null {
  const group = cuts.filter((c) => angleKey(c.elevation) === angleKey(angle));
  if (group.length === 0) return null;
  const avail = products?.[product];
  const carriers = avail ? group.filter((c) => avail.includes(c.cut)) : group;
  const pool = carriers.length > 0 ? carriers : group;
  return Math.min(...pool.map((c) => c.cut));
}

/** Dedupe cuts into one TILT entry per unique elevation angle (ascending),
 * each mapped to the cut that carries `product`. */
export function cutsByAngle(
  cuts: L2CutInfo[],
  products: Partial<Record<L2ProductId, number[]>> | null,
  product: L2ProductId,
): L2TiltAngle[] {
  const angles: number[] = [];
  const seen = new Set<string>();
  for (const c of cuts) {
    const key = angleKey(c.elevation);
    if (seen.has(key)) continue;
    seen.add(key);
    angles.push(c.elevation);
  }
  angles.sort((a, b) => a - b);
  const out: L2TiltAngle[] = [];
  for (const angle of angles) {
    const cut = cutForAngleProduct(cuts, products, angle, product);
    if (cut != null) out.push({ angle: Math.round(angle * 10) / 10, cut });
  }
  return out;
}

/** "0.5°"-style tilt chip label from an elevation angle. */
export function elevationLabel(deg: number): string {
  return `${deg.toFixed(1)}°`;
}

/** Honest product qualifier: "Super-Res" only when the tilt-1 reflectivity
 * gate spacing is ≤ 250 m; otherwise the volume is a legacy-resolution
 * scan and we say so. */
export function resolutionQualifier(status: L2Status | null): 'SUPER-RES' | 'LEGACY' {
  const tilt1 = status?.cuts?.find((c) => c.cut === 1);
  return tilt1 && tilt1.gateSpacing > 0 && tilt1.gateSpacing <= 250 ? 'SUPER-RES' : 'LEGACY';
}

export interface L2ChipModel {
  /** Which tile URL the map should mount. */
  tiles: 'l2' | 'iem' | 'none';
  /** Chip text (null → no chip). */
  chip: string | null;
  /** Chip tone. */
  tone: 'ok' | 'warn' | null;
}

/** Honest UI model for site mode: engine state → which tiles to mount +
 * which chip to show.
 *  - downloading → no raster source (MapLibre would flag 202s as errors),
 *    "DOWNLOADING LEVEL-2 VOLUME…" chip
 *  - ready       → L2 tiles + "UPDRAFT L2" volume-time chip
 *  - error       → IEM fallback tiles (products with an analog) + honest
 *    chip; products with no analog get no tiles + the same chip */
export function l2ChipModel(state: L2EngineState, volumeTimeIso: string | null): L2ChipModel {
  switch (state) {
    case 'ready': {
      const t = volumeTimeIso ? formatVolTime(volumeTimeIso) : '—';
      return { tiles: 'l2', chip: `RENDERING ENGINE: UPDRAFT L2 · VOL ${t}`, tone: 'ok' };
    }
    case 'error':
      return { tiles: 'iem', chip: 'L2 ENGINE UNAVAILABLE — IEM FALLBACK', tone: 'warn' };
    case 'downloading':
    case 'idle':
      // IEM mosaic paints instantly as the underlay while the volume
      // downloads — the map is never blank; L2 tiles swap in when ready.
      return { tiles: 'iem', chip: 'DOWNLOADING LEVEL-2 VOLUME…', tone: 'warn' };
  }
}

/** Volume time for chips: HH:MMZ. */
export function formatVolTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}Z`;
}
