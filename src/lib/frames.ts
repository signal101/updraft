// Frame-based national radar (v14 Wave 6) — the "complete rework" of mosaic
// delivery. The tile path served each viewport as 40–60 individual 256 px
// requests against IEM's origin (0.7–3.5 s cold each): zooming or panning
// visibly trickled in over 30–90 s and read as "not functioning" next to
// WeatherFront/RadarScope, which swap COMPLETE pre-rendered frames.
//
// The frame path: CONUS is partitioned into a fixed 5×3 grid of regions in
// EPSG:900913; each (region × 5-min offset) is ONE 1024 px WMS image
// (~2–10 s to generate upstream, ~120–550 KB). The server warms all
// 10 offsets × 15 regions in the background; the client mounts 15 image
// sources and swaps frames atomically — pan/zoom costs ZERO requests and
// loop playback never trickles. Measured 2026-08-06: IEM WMS serves the
// m10m…m55m offsets in ~2–10 s at 1024 px; 2048 px is 35 s+ (uncached) and
// was rejected. Image maps pixel-exact in mercator space because the WMS
// bbox is linear in EPSG:900913 meters and MapLibre interpolates the image
// linearly between the same mercator corners.

import { frameStamp, type RadarFrame } from "./map-utils";

/** Web-mercator meters for a longitude. */
export function mercX(lon: number): number {
  return (lon * 20037508.342789244) / 180;
}

/** Web-mercator meters for a latitude. */
export function mercY(lat: number): number {
  const r = (lat * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + r / 2)) * 6378137;
}

/** Longitude for a web-mercator x (meters). */
export function mercXToLon(x: number): number {
  return (x * 180) / 20037508.342789244;
}

/** Latitude for a web-mercator y (meters). */
export function mercYToLat(y: number): number {
  return (Math.atan(Math.exp(y / 6378137)) * 2 - Math.PI / 2) * (180 / Math.PI);
}

/** CONUS frame grid extent (lon/lat) — matches the tile path's CONUS_BBOX. */
export const FRAME_GRID = {
  lonMin: -130,
  lonMax: -65,
  latMin: 24,
  latMax: 50,
  cols: 5,
  rows: 3,
} as const;

export interface FrameRegion {
  /** 0..14, row-major from the NORTH-west corner. */
  id: number;
  /** EPSG:900913 bbox [x0, y0, x1, y1] for the WMS request. */
  bbox: [number, number, number, number];
  /** MapLibre image-source coordinates: [TL, TR, BR, BL] in lon/lat. */
  coordinates: [[number, number], [number, number], [number, number], [number, number]];
}

/** Build the fixed region grid (row-major, north row first). */
export function frameRegions(): FrameRegion[] {
  const x0 = mercX(FRAME_GRID.lonMin);
  const x1 = mercX(FRAME_GRID.lonMax);
  const y0 = mercY(FRAME_GRID.latMin);
  const y1 = mercY(FRAME_GRID.latMax);
  const dx = (x1 - x0) / FRAME_GRID.cols;
  const dy = (y1 - y0) / FRAME_GRID.rows;
  const out: FrameRegion[] = [];
  for (let row = 0; row < FRAME_GRID.rows; row++) {
    for (let col = 0; col < FRAME_GRID.cols; col++) {
      const rx0 = x0 + col * dx;
      const rx1 = rx0 + dx;
      const ryTop = y1 - row * dy;
      const ryBot = ryTop - dy;
      out.push({
        id: row * FRAME_GRID.cols + col,
        bbox: [rx0, ryBot, rx1, ryTop],
        coordinates: [
          [mercXToLon(rx0), mercYToLat(ryTop)],
          [mercXToLon(rx1), mercYToLat(ryTop)],
          [mercXToLon(rx1), mercYToLat(ryBot)],
          [mercXToLon(rx0), mercYToLat(ryBot)],
        ],
      });
    }
  }
  return out;
}

export const FRAME_REGIONS: readonly FrameRegion[] = frameRegions();

/** Loop offsets served as frames (IEM WMS mXXm snapshot layers). m10m is
 * the newest SAFE offset: the mosaic for valid time T finishes building
 * ~4–8 min after T (the Wave 4B build-lag measurement) — m05m can point at
 * a not-yet-written snapshot early in each window. 10 frames × 5 min spans
 * the last hour minus the build guard; the transport label stays "1H". */
export const FRAME_OFFSETS = [
  "m10m",
  "m15m",
  "m20m",
  "m25m",
  "m30m",
  "m35m",
  "m40m",
  "m45m",
  "m50m",
  "m55m",
] as const;
export type FrameOffset = (typeof FRAME_OFFSETS)[number];

export const FRAME_IMAGE_PX = 1024;
/** v14 Wave 7 speed/sharpness: high-zoom viewports mount 2048 px frames for
 * the regions on screen (2× linear detail — the std 1024 px frame spans
 * ~11.6° of longitude, which pixels-out past ~z6.5). */
export const FRAME_IMAGE_PX_HI = 2048;
/** Zoom at/above which viewport regions swap to hi-DPI frames. */
export const FRAME_HI_ZOOM = 6.5;

/** IEM WMS GetMap URL for one (region, offset) — server-side only; the
 * route builds these from constants so clients can never inject a bbox. */
export function frameWmsUrl(region: FrameRegion, offset: FrameOffset, px: number = FRAME_IMAGE_PX): string {
  const [x0, y0, x1, y1] = region.bbox.map((v) => Math.round(v));
  return (
    `https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi` +
    `?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap` +
    `&LAYERS=nexrad-n0q-900913-${offset}-conus&STYLES=default&CRS=EPSG:900913` +
    `&BBOX=${x0},${y0},${x1},${y1}&WIDTH=${px}&HEIGHT=${px}` +
    `&FORMAT=image/png&TRANSPARENT=TRUE`
  );
}

/** Our proxied frame URL (what the client mounts). `hi` = the 2048 px
 * viewport-detail variant (separate route namespace + cache). */
export function frameUrl(regionId: number, offset: FrameOffset, hi = false): string {
  return hi
    ? `/api/frames/n0q/hi/${regionId}/${offset}.png`
    : `/api/frames/n0q/${regionId}/${offset}.png`;
}

/** Validate + parse a frame request path. */
export function parseFrameRequest(
  region: string,
  offsetFile: string,
): { region: FrameRegion; offset: FrameOffset } | null {
  if (!/^\d{1,2}$/.test(region)) return null;
  const m = /^(m[0-9]{2}m)\.png$/.exec(offsetFile);
  if (!m) return null;
  const off = FRAME_OFFSETS.find((o) => o === m[1]);
  const reg = FRAME_REGIONS[Number(region)];
  if (!off || !reg) return null;
  return { region: reg, offset: off };
}

/** Freshness bucket for the rolling offset layers: an mXXm image refers to
 * a new snapshot after every 5-min boundary, so cache entries key on the
 * absolute 5-min bucket they were fetched in — the SAME floor math as
 * computeRadarFrames, aligned with IEM's roll (never served older than
 * ~5 min, never refetched within one). The previous 4-min bucket both kept
 * content ~4 min staler than the true roll and forced ~150 wasted refetches
 * per flip (the bucket rolled 1 min before the content did). */
export const FRAME_TTL_MS = 300_000;
export function frameCacheBucket(nowMs: number): number {
  return Math.floor(nowMs / FRAME_TTL_MS);
}

/** Client-side frame URL with the content bucket as a cache-buster. The
 * path is stable (SW + browser caches key on it), and the `?b=` token rolls
 * with the bucket so a post-roll re-sync deterministically refetches the
 * new content instead of reusing a same-bucket cached copy. The server
 * route ignores the query; the SW frame cache is sized for two buckets. */
export function frameImageUrl(regionId: number, offset: FrameOffset, nowMs: number, hi = false): string {
  return `${frameUrl(regionId, offset, hi)}?b=${frameCacheBucket(nowMs)}`;
}

/** Region lon/lat extents (precomputed once from the Mercator coordinates). */
const REGION_EXTENTS: ReadonlyArray<{ id: number; w: number; s: number; e: number; n: number }> =
  FRAME_REGIONS.map((r) => {
    const lons = r.coordinates.map((c) => c[0]);
    const lats = r.coordinates.map((c) => c[1]);
    return {
      id: r.id,
      w: Math.min(...lons),
      e: Math.max(...lons),
      s: Math.min(...lats),
      n: Math.max(...lats),
    };
  });

/** Ids of the regions intersecting a lng/lat viewport (hi-DPI swap set). */
export function regionIdsInBounds(w: number, s: number, e: number, n: number): number[] {
  // Antimeridian-proof enough for CONUS: clamp the query to the grid.
  return REGION_EXTENTS.filter((r) => r.w <= e && r.e >= w && r.s <= n && r.n >= s).map((r) => r.id);
}

// --------------------------------------------------- A/B frame buffering
// v14 Wave 8: two image sources + layers per region (30 total, ~30 × 4 MB
// GPU — bounded). While frame k shows from the front set, frame k+1 loads
// into the hidden back set; the loop tick swaps visibility only, atomic
// across all 15 regions (no tearing), and a not-ready back buffer HOLDS
// frame k instead of showing a partial frame.

/** A/B double-buffer eligibility. The back buffer doubles frame GPU memory
 * (~60 MB → ~120 MB bounded), so low-memory devices (deviceMemory < 4) and
 * coarse-pointer mobiles keep the single-buffer updateImage path (the old
 * image still stays on screen until the new one lands — MapLibre semantics). */
export function frameDoubleBufferOK(caps: { deviceMemory?: number | null; coarsePointer: boolean }): boolean {
  if (caps.coarsePointer) return false;
  if (caps.deviceMemory != null && caps.deviceMemory < 4) return false;
  return true;
}

/** Content identity of one frame's 15-region image set: the WMS offset, the
 * content bucket (a roll = new content under the same offset), and the
 * hi-DPI viewport region set. Two playlist frames never share an offset, so
 * this uniquely names what a buffer holds — the sync guard keys on it so
 * opacity ticks / unrelated prop changes never refetch (updateImage ALWAYS
 * refetches). */
export function frameContentSig(
  offset: FrameOffset,
  nowMs: number,
  hiRegionIds: readonly number[] | null,
): string {
  const hi =
    hiRegionIds && hiRegionIds.length > 0 ? `hi:${[...hiRegionIds].sort((a, b) => a - b).join(",")}` : "std";
  return `${offset}|${frameCacheBucket(nowMs)}|${hi}`;
}

// ------------------------------------------------------------- 1H playlist
// The frame engine's national "1H" loop playlist: ten 5-min frames whose
// stamps are the TRUE valid times (so the transport bar keeps telling the
// truth about data age) and whose `frameOffset` marks the entry as
// frame-engine-rendered — LiveMap mounts 15 image sources and never
// touches the tile path while every frame carries one.

export interface FrameRadarFrame extends RadarFrame {
  frameOffset: FrameOffset;
}

/** Ten frames, oldest → newest (m55m … m10m). Newest = floor−2 steps behind
 * now — the same build-lag guard as computeRadarFrames (the mosaic for
 * valid time T finishes ~4–8 min after T). The label stays "1H": 50 min of
 * frames behind a ~10–15 min freshness guard. */
export function computeFrameRadarFrames(now: number = Date.now()): FrameRadarFrame[] {
  const stepMs = 5 * 60_000;
  const latest = Math.floor(now / stepMs) * stepMs - 2 * stepMs;
  // FRAME_OFFSETS is newest-first; the playlist is oldest-first.
  return FRAME_OFFSETS.map((offset, k) => {
    const date = new Date(latest - k * stepMs);
    return { stamp: frameStamp(date), date, frameOffset: offset };
  }).reverse();
}
