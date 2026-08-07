// RealEarth (SSEC/CIMSS, University of Wisconsin–Madison) satellite registry —
// GOES-East (G19) / GOES-West (G18) ABI imagery for the Live page SATELLITE
// mode. All endpoints verified live 2026-08-04:
//   latest       /tiles/{PRODUCT_ID}/{z}/{x}/{y}.png
//   timestamped  /tiles/{PRODUCT_ID}/{YYYYMMDD}/{HHMMSS}/{z}/{x}/{y}.png
//                (7-day depth; a bad stamp → clean 404 on every tile)
//   times API    /api/times?products={PRODUCT_ID}
//                → { "<PRODUCT_ID>": ["YYYYMMDD.HHMMSS", …] } ascending;
//                an UNKNOWN product returns a bare [] (not an object).
// GLM lightning (GOESEastGLMFEDRadC) is a separate raster above the ABI layer.
// NEVER use RealEarth for model data — its HRRR/RAP products are frozen.
// Geostationary pixels are ~2 km, so layers cap at zoom 7 (mesoscale sectors
// scan every 60 s, CONUS every 5–10 min).

import { tileUrlViaProxy } from './tile-proxy';

export const SAT_TILE = 'https://realearth.ssec.wisc.edu/tiles';
export const SAT_TIMES_API = 'https://realearth.ssec.wisc.edu/api/times';
export const SAT_ATTRIBUTION = 'SSEC/CIMSS, University of Wisconsin–Madison';
/** Geostationary ~2 km pixels — nothing real to see past zoom 7. */
export const SAT_MAX_ZOOM = 7;
/** Loop depth: the most recent N scans from the times API. */
export const SAT_FRAME_COUNT = 24;

export const SAT_SATELLITES = ['G19', 'G18'] as const;
export type SatSatellite = (typeof SAT_SATELLITES)[number];

export const SAT_SECTORS = ['CONUS', 'FD', 'MESO1', 'MESO2'] as const;
export type SatSector = (typeof SAT_SECTORS)[number];

export const SAT_SATELLITE_META: Record<SatSatellite, { label: string; blurb: string }> = {
  G19: { label: 'GOES-East', blurb: 'G19 · 75.2°W' },
  G18: { label: 'GOES-West', blurb: 'G18 · 137.2°W' },
};

export const SAT_SECTOR_META: Record<SatSector, { label: string; blurb: string }> = {
  CONUS: { label: 'CONUS', blurb: '5–10 min scans' },
  FD: { label: 'Full disk', blurb: '10 min scans' },
  MESO1: { label: 'Meso 1', blurb: '60 s scans' },
  MESO2: { label: 'Meso 2', blurb: '60 s scans' },
};

export interface SatProductSpec {
  id: string;
  label: string;
  /** One-line plain-English description under the picker. */
  desc: string;
  group: 'composite' | 'rgb' | 'band';
}

export const SAT_COMPOSITE_PRODUCTS: readonly SatProductSpec[] = [
  {
    id: 'geo-color',
    label: 'GeoColor',
    desc: 'Daytime true color blended with nighttime IR city lights',
    group: 'composite',
  },
  {
    id: 'true-color',
    label: 'True Color',
    desc: 'Visible RGB composite — daylight side only',
    group: 'composite',
  },
];

export const SAT_RGB_PRODUCTS: readonly SatProductSpec[] = [
  {
    id: 'ir-sandwich',
    label: 'IR Sandwich',
    desc: 'Cold IR cloud tops overlaid on visible texture',
    group: 'rgb',
  },
  {
    id: 'night-microphysics',
    label: 'Night Microphysics',
    desc: 'Nighttime RGB separating fog/low cloud from thick storm cloud',
    group: 'rgb',
  },
  {
    id: 'airmass',
    label: 'Airmass',
    desc: 'Jet stream, stratospheric intrusions, and air-mass boundaries',
    group: 'rgb',
  },
  {
    id: 'convection',
    label: 'Convection',
    desc: 'Severe-storm cloud-top features — overshooting tops pop yellow',
    group: 'rgb',
  },
  {
    id: 'dust',
    label: 'Dust',
    desc: 'Airborne dust (magenta) versus cloud',
    group: 'rgb',
  },
  {
    id: 'ash',
    label: 'Ash',
    desc: 'Volcanic ash plumes versus meteorological cloud',
    group: 'rgb',
  },
];

/** ABI bands 01–16 with human labels (verified served 2026-08-04). */
export const SAT_BANDS: readonly SatProductSpec[] = [
  { id: 'BAND01', label: 'Blue visible 0.47µm', desc: 'ABI Band 1 — blue visible 0.47µm (aerosols, smoke)', group: 'band' },
  { id: 'BAND02', label: 'Red visible 0.64µm', desc: 'ABI Band 2 — red visible 0.64µm (sharpest visible channel)', group: 'band' },
  { id: 'BAND03', label: 'Veggie 0.86µm', desc: 'ABI Band 3 — near-IR “veggie” 0.86µm (vegetation, burn scars)', group: 'band' },
  { id: 'BAND04', label: 'Cirrus 1.38µm', desc: 'ABI Band 4 — cirrus 1.38µm (thin high cloud)', group: 'band' },
  { id: 'BAND05', label: 'Snow/ice 1.61µm', desc: 'ABI Band 5 — snow/ice 1.61µm (cloud phase, snow cover)', group: 'band' },
  { id: 'BAND06', label: 'Cloud particle 2.24µm', desc: 'ABI Band 6 — cloud particle size 2.24µm', group: 'band' },
  { id: 'BAND07', label: 'Shortwave IR 3.9µm', desc: 'ABI Band 7 — shortwave IR 3.9µm (fires, fog, low cloud)', group: 'band' },
  { id: 'BAND08', label: 'Upper water vapor 6.2µm', desc: 'ABI Band 8 — upper-level water vapor 6.2µm', group: 'band' },
  { id: 'BAND09', label: 'Mid water vapor 6.9µm', desc: 'ABI Band 9 — mid-level water vapor 6.9µm', group: 'band' },
  { id: 'BAND10', label: 'Lower water vapor 7.3µm', desc: 'ABI Band 10 — lower-level water vapor 7.3µm', group: 'band' },
  { id: 'BAND11', label: 'Cloud-top IR 8.4µm', desc: 'ABI Band 11 — cloud-top phase 8.4µm', group: 'band' },
  { id: 'BAND12', label: 'Ozone IR 9.6µm', desc: 'ABI Band 12 — ozone 9.6µm (stratospheric intrusions)', group: 'band' },
  { id: 'BAND13', label: 'Clean IR 10.3µm', desc: 'ABI Band 13 — clean longwave IR 10.3µm (classic IR imagery)', group: 'band' },
  { id: 'BAND14', label: 'Longwave IR 11.2µm', desc: 'ABI Band 14 — longwave IR 11.2µm', group: 'band' },
  { id: 'BAND15', label: 'Dirty IR 12.3µm', desc: 'ABI Band 15 — “dirty” longwave IR 12.3µm', group: 'band' },
  { id: 'BAND16', label: 'CO2 longwave 13.3µm', desc: 'ABI Band 16 — CO2 longwave 13.3µm (cloud-top height)', group: 'band' },
];

export const SAT_PRODUCTS: Readonly<Record<string, SatProductSpec>> = Object.fromEntries(
  [...SAT_COMPOSITE_PRODUCTS, ...SAT_RGB_PRODUCTS, ...SAT_BANDS].map((p) => [p.id, p]),
);

export const SAT_PRODUCT_IDS = Object.keys(SAT_PRODUCTS);

export interface SatSelection {
  sat: SatSatellite;
  sector: SatSector;
  product: string;
}

export const DEFAULT_SAT: SatSelection = { sat: 'G19', sector: 'CONUS', product: 'geo-color' };

/** RealEarth product id, e.g. G19-ABI-CONUS-geo-color / G18-ABI-MESO1-BAND13. */
export function satProductId(sel: SatSelection): string {
  return `${sel.sat}-ABI-${sel.sector}-${sel.product}`;
}

/** Latest-image tile template. */
export function satLatestTileUrl(productId: string): string {
  // v11 Wave 2D: proxied through /api/tiles when usable (breaker → direct).
  return tileUrlViaProxy('sat', `${productId}/{z}/{x}/{y}.png`, `${SAT_TILE}/${productId}/{z}/{x}/{y}.png`);
}

/** Timestamped tile template. `stamp` is YYYYMMDDHHMMSS (the parser's
 * normalized form of the API's "YYYYMMDD.HHMMSS" entries). */
export function satFrameTileUrl(productId: string, stamp: string): string {
  const ymd = stamp.slice(0, 8);
  const hms = stamp.slice(8, 14);
  return tileUrlViaProxy(
    'sat',
    `${productId}/${ymd}/${hms}/{z}/{x}/{y}.png`,
    `${SAT_TILE}/${productId}/${ymd}/${hms}/{z}/{x}/{y}.png`,
  );
}

/** GLM lightning (flash extent density) — separate raster above the ABI layer. */
export const GLM_PRODUCT_ID = 'GOESEastGLMFEDRadC';

export function glmTileUrl(): string {
  return tileUrlViaProxy('glm', `{z}/{x}/{y}.png`, `${SAT_TILE}/${GLM_PRODUCT_ID}/{z}/{x}/{y}.png`);
}

export function satTimesApiUrl(productId: string): string {
  return `${SAT_TIMES_API}?products=${encodeURIComponent(productId)}`;
}

// ------------------------------------------------------------- times parser

export interface SatFrame {
  /** YYYYMMDDHHMMSS — feeds satFrameTileUrl. */
  stamp: string;
  /** "HH:MM UTC" transport label. */
  label: string;
}

/** Normalize the RealEarth times API body for one product: keeps only
 * well-formed "YYYYMMDD.HHMMSS" entries, maps to {stamp, label}, and returns
 * the most recent `max` frames (oldest → newest). Tolerates the bare [] the
 * API returns for unknown products, junk entries, and missing keys. */
export function parseSatTimes(body: unknown, productId: string, max: number = SAT_FRAME_COUNT): SatFrame[] {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return [];
  const list = (body as Record<string, unknown>)[productId];
  if (!Array.isArray(list)) return [];
  const frames: SatFrame[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const m = /^(\d{4})(\d{2})(\d{2})\.(\d{2})(\d{2})(\d{2})$/.exec(raw.trim());
    if (!m) continue;
    frames.push({
      stamp: `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}${m[6]}`,
      label: `${m[4]}:${m[5]} UTC`,
    });
  }
  return frames.slice(-Math.max(1, max));
}
