// Radar source registry — every radar layer the Live map can show, as a
// discriminated union with URL builders, labels/units/legend stops, and
// URL-param (de)serialization (`radar=national:n0q` | `radar=site:KOHX:N0U`).
//
// Tile endpoints (IEM TMS, all verified live 2026-08):
//   national USCOMP N0Q mosaic  ridge::USCOMP-N0Q-{stamp}   (loop, via map-utils)
//   national echo tops          nexrad-eet/{z}/{x}/{y}.png  (static latest)
//   MRMS Q2 precip              q2-n1p | q2-hsr | q2-p24h   (static latest)
//   single-site RIDGE           ridge::{SITE}-{PRODUCT}-0   (-0 = latest scan)
// Only N0Q/N0B/N0U/N0S/NET/N0Z are served for single sites — everything else
// 503s. Verified 2026-08: single-site recency indexes >0 are FAKE (every
// positive index returns a byte-identical copy of the latest scan, negative
// indexes return an all-red error tile, and archive timestamps 503), so site
// mode is strictly latest-scan — the only real loop is the national mosaic.

import { NEXRAD_SITES } from './nexrad-sites';
import type { NexradSite } from './nexrad-sites';
import { tileUrlViaProxy } from './tile-proxy';

export const IEM_TILE = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';

export const NATIONAL_PRODUCTS = ['n0q', 'eet', 'q2-n1p', 'q2-hsr', 'q2-p24h', 'q2-p48h', 'q2-p72h'] as const;
export type NationalProduct = (typeof NATIONAL_PRODUCTS)[number];

// v11 Wave 1B: the MRMS/observed products live in the Live page's OBS mode,
// not the RADAR mode's national picker (RADAR national = the n0q mosaic).
// The products themselves are unchanged — same IEM tiles, same static-latest
// behavior — only their panel home moved.
export const OBS_PRODUCTS = ['q2-n1p', 'q2-hsr', 'q2-p24h', 'q2-p48h', 'q2-p72h', 'eet'] as const;
export type ObsProduct = (typeof OBS_PRODUCTS)[number];
export const DEFAULT_OBS: ObsProduct = 'q2-n1p';

/** National products shown by the RADAR-mode picker (the animated mosaic). */
export const RADAR_NATIONAL_PRODUCTS: readonly NationalProduct[] = ['n0q'];

export function isObsProduct(p: NationalProduct): p is ObsProduct {
  return (OBS_PRODUCTS as readonly string[]).includes(p);
}

/** Parse `obs=q2-hsr` (deep link). Null when malformed/unknown. */
export function parseObsProduct(v: string | null | undefined): ObsProduct | null {
  return v && (OBS_PRODUCTS as readonly string[]).includes(v.trim()) ? (v.trim() as ObsProduct) : null;
}

// Wave 3B: single-site products are OUR Level-2 engine's products (the
// WeatherFront-parity tree) — the IEM RIDGE codes survive only as the
// engine-error fallback (and only ref/vel/srv have an IEM analog).
export const SITE_PRODUCTS = ['ref', 'vel', 'srv', 'sw', 'cc', 'zdr', 'kdp'] as const;
export type SiteProduct = (typeof SITE_PRODUCTS)[number];

/** IEM fallback tile code per site product; null = no honest fallback. */
export const SITE_PRODUCT_IEM_FALLBACK: Record<SiteProduct, 'N0Q' | 'N0U' | 'N0S' | null> = {
  ref: 'N0Q',
  vel: 'N0U',
  srv: 'N0S',
  sw: null,
  cc: null,
  zdr: null,
  kdp: null,
};

/** WeatherFront-style product tree grouping for the site panel. */
export const SITE_PRODUCT_GROUPS: ReadonlyArray<{ id: string; label: string; products: readonly SiteProduct[] }> = [
  { id: 'standard', label: 'Standard', products: ['ref', 'vel', 'srv', 'sw'] },
  { id: 'dualpol', label: 'Dual-Polarization', products: ['cc', 'zdr', 'kdp'] },
];

export type RadarSource =
  | { kind: 'national'; product: NationalProduct }
  | { kind: 'site'; site: string; product: SiteProduct };

export const DEFAULT_RADAR: RadarSource = { kind: 'national', product: 'n0q' };

export interface RadarLegendStop {
  color: string;
  label: string;
}

export interface RadarProductMeta {
  /** Short chip/label text. */
  label: string;
  /** Plain-English sublabel for the picker. */
  sub: string;
  unit: string;
  /** Legend color stops (low → high). */
  legend: RadarLegendStop[];
  /** True when the product animates as a frame loop (USCOMP only). */
  loop: boolean;
}

const DBZ_LEGEND: RadarLegendStop[] = [
  { color: '#4ADE80', label: '10' },
  { color: '#A3C94F', label: '20' },
  { color: '#F2A93B', label: '35' },
  { color: '#E2674A', label: '50' },
  { color: '#E5484D', label: '60' },
  { color: '#D64FC9', label: '70+' },
];

/** Velocity: inbound (toward radar) green, outbound red; knots. */
const VEL_LEGEND: RadarLegendStop[] = [
  { color: '#15803D', label: '-60' },
  { color: '#4ADE80', label: '-30' },
  { color: '#0A101D', label: '0' },
  { color: '#E2674A', label: '+30' },
  { color: '#B91C1C', label: '+60' },
];

const EET_LEGEND: RadarLegendStop[] = [
  { color: '#1E3A5F', label: '5' },
  { color: '#2F6F8F', label: '15' },
  { color: '#7FA8C9', label: '25' },
  { color: '#F2A93B', label: '40' },
  { color: '#E5484D', label: '60' },
];

const Q2_LEGEND: RadarLegendStop[] = [
  { color: '#164E63', label: '0.1' },
  { color: '#0E7490', label: '0.5' },
  { color: '#22C55E', label: '1' },
  { color: '#F2A93B', label: '2' },
  { color: '#E5484D', label: '4+' },
];

export const NATIONAL_PRODUCT_META: Record<NationalProduct, RadarProductMeta> = {
  n0q: {
    label: 'Composite reflectivity',
    sub: 'National mosaic · animated loop',
    unit: 'dBZ',
    legend: DBZ_LEGEND,
    loop: true,
  },
  eet: {
    label: 'Echo tops',
    sub: 'National mosaic · storm top height',
    unit: 'kft',
    legend: EET_LEGEND,
    loop: false,
  },
  'q2-n1p': {
    label: 'Precip · 1 hour',
    sub: 'MRMS Q2 · 1-hour precipitation',
    unit: 'in',
    legend: Q2_LEGEND,
    loop: false,
  },
  'q2-hsr': {
    label: 'Precip · storm total',
    sub: 'MRMS Q2 · hourly storm total',
    unit: 'in',
    legend: Q2_LEGEND,
    loop: false,
  },
  'q2-p24h': {
    label: 'Precip · 24 hours',
    sub: 'MRMS Q2 · 24-hour precipitation',
    unit: 'in',
    legend: Q2_LEGEND,
    loop: false,
  },
  'q2-p48h': {
    label: 'Precip · 48 hours',
    sub: 'MRMS Q2 · 48-hour precipitation',
    unit: 'in',
    legend: Q2_LEGEND,
    loop: false,
  },
  'q2-p72h': {
    label: 'Precip · 72 hours',
    sub: 'MRMS Q2 · 72-hour precipitation',
    unit: 'in',
    legend: Q2_LEGEND,
    loop: false,
  },
};

/** Spectrum width: light→dark blue/violet ramp (matches the server). */
const SW_LEGEND: RadarLegendStop[] = [
  { color: '#DFE9FF', label: '0' },
  { color: '#8AA8F0', label: '8' },
  { color: '#3F5FC4', label: '16' },
  { color: '#332A80', label: '24' },
  { color: '#2A104A', label: '32+' },
];

/** Correlation coefficient: gray/blue low, green→yellow→red high. */
const CC_LEGEND: RadarLegendStop[] = [
  { color: '#9C9C9C', label: '0.7' },
  { color: '#5A5AD2', label: '0.8' },
  { color: '#00BB00', label: '0.9' },
  { color: '#FFFF00', label: '0.97' },
  { color: '#FF0000', label: '1.02+' },
];

/** Differential reflectivity (ICD-2620003T anchors). */
const ZDR_LEGEND: RadarLegendStop[] = [
  { color: '#404040', label: '-4' },
  { color: '#C9C9C9', label: '-0.5' },
  { color: '#2398D3', label: '0.5' },
  { color: '#57DB56', label: '1.5' },
  { color: '#FF9045', label: '2.5' },
  { color: '#DA0000', label: '3' },
  { color: '#FFFFFF', label: '6+' },
];

/** Specific differential phase (°/km). */
const KDP_LEGEND: RadarLegendStop[] = [
  { color: '#767676', label: '-2' },
  { color: '#0080FF', label: '0' },
  { color: '#00BB00', label: '1' },
  { color: '#FFFF00', label: '2' },
  { color: '#FF8700', label: '4' },
  { color: '#FF0000', label: '5+' },
];

export const SITE_PRODUCT_META: Record<SiteProduct, RadarProductMeta> = {
  ref: { label: 'Reflectivity', sub: 'Raw Level-2 base reflectivity · Updraft L2 engine', unit: 'dBZ', legend: DBZ_LEGEND, loop: true },
  vel: { label: 'Velocity', sub: 'Mean radial velocity · inbound green / outbound red', unit: 'kt', legend: VEL_LEGEND, loop: true },
  srv: { label: 'Storm-Relative Velocity', sub: 'Velocity minus Bunkers storm motion (HRRR sounding)', unit: 'kt', legend: VEL_LEGEND, loop: true },
  sw: { label: 'Spectrum Width', sub: 'Velocity dispersion · turbulence / shear', unit: 'kt', legend: SW_LEGEND, loop: true },
  cc: { label: 'Correlation Coefficient', sub: 'Dual-pol ρHV · meteorological vs debris/clutter', unit: '', legend: CC_LEGEND, loop: true },
  zdr: { label: 'Differential Reflectivity', sub: 'Dual-pol ZDR · hydrometeor shape', unit: 'dB', legend: ZDR_LEGEND, loop: true },
  kdp: { label: 'Specific Diff. Phase', sub: 'KDP derived from ΦDP · heavy-rain core', unit: '°/km', legend: KDP_LEGEND, loop: true },
};

export function radarProductMeta(src: RadarSource): RadarProductMeta {
  return src.kind === 'national' ? NATIONAL_PRODUCT_META[src.product] : SITE_PRODUCT_META[src.product];
}

// ------------------------------------------------------------ URL builders

/**
 * National product tile URL. `n0q` is the animated USCOMP mosaic and needs a
 * 10-minute frame stamp (see map-utils.computeRadarFrames / radarTileUrl —
 * the stamp variant lives there); the others are static "latest" layers.
 */
export function nationalTileUrl(product: NationalProduct, stamp?: string): string {
  if (product === 'n0q') {
    if (!stamp) throw new Error('nationalTileUrl(n0q) requires a frame stamp');
    return tileUrlViaProxy('ridge', `USCOMP-N0Q-${stamp}/{z}/{x}/{y}.png`, `${IEM_TILE}/ridge::USCOMP-N0Q-${stamp}/{z}/{x}/{y}.png`);
  }
  if (product === 'eet') return tileUrlViaProxy('ridge', `nexrad-eet/{z}/{x}/{y}.png`, `${IEM_TILE}/nexrad-eet/{z}/{x}/{y}.png`);
  // q2-n1p | q2-hsr | q2-p24h | q2-p48h | q2-p72h
  return tileUrlViaProxy('ridge', `${product}/{z}/{x}/{y}.png`, `${IEM_TILE}/${product}/{z}/{x}/{y}.png`);
}

/** Single-site IEM FALLBACK tile URL (Wave 3B: only reached when the L2
 * engine errors). `-0` is IEM's "latest scan" index. Products without an
 * IEM analog (sw/cc/zdr/kdp) have NO honest fallback → null. */
export function siteTileUrl(site: string, product: SiteProduct): string | null {
  const code = SITE_PRODUCT_IEM_FALLBACK[product];
  if (!code) return null;
  const token = `${site.toUpperCase()}-${code}-0`;
  return tileUrlViaProxy('ridge', `${token}/{z}/{x}/{y}.png`, `${IEM_TILE}/ridge::${token}/{z}/{x}/{y}.png`);
}

// ------------------------------------------------------ URL param round-trip

export function serializeRadar(src: RadarSource): string {
  return src.kind === 'national' ? `national:${src.product}` : `site:${src.site}:${src.product}`;
}

/** Parse `radar=national:n0q` | `radar=site:KOHX:N0U`. Null when malformed or
 * the site is not a known online WSR-88D. */
export function parseRadar(v: string | null | undefined): RadarSource | null {
  if (!v) return null;
  const parts = v.trim().split(':');
  if (parts.length === 2 && parts[0] === 'national') {
    return (NATIONAL_PRODUCTS as readonly string[]).includes(parts[1])
      ? { kind: 'national', product: parts[1] as NationalProduct }
      : null;
  }
  if (parts.length === 3 && parts[0] === 'site') {
    const site = parts[1].toUpperCase();
    const product = parts[2].toLowerCase();
    if (!/^[KPTH][A-Z0-9]{3}$/.test(site)) return null;
    if (!(SITE_PRODUCTS as readonly string[]).includes(product)) return null;
    if (!siteById(site)) return null;
    return { kind: 'site', site, product: product as SiteProduct };
  }
  return null;
}

// --------------------------------------------------------------- site lookup

const BY_ID = new Map<string, NexradSite>(NEXRAD_SITES.map((s) => [s.id4, s]));

export function siteById(id4: string | null | undefined): NexradSite | undefined {
  return id4 ? BY_ID.get(id4.toUpperCase()) : undefined;
}

/** Nearest online WSR-88D to a point (great-circle, equirectangular approx —
 * plenty at these distances). */
export function nearestSite(lat: number, lon: number): NexradSite | null {
  let best: NexradSite | null = null;
  let bestD = Infinity;
  const latRad = (lat * Math.PI) / 180;
  for (const s of NEXRAD_SITES) {
    const dLat = ((s.lat - lat) * Math.PI) / 180;
    const dLon = ((s.lon - lon) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(latRad) * Math.cos((s.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    const d = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/** Case-insensitive filter for the site picker (id / city name / state). */
export function filterSites(query: string): NexradSite[] {
  const q = query.trim().toUpperCase();
  if (!q) return NEXRAD_SITES;
  return NEXRAD_SITES.filter(
    (s) =>
      s.id4.includes(q) ||
      s.id4.slice(1).includes(q) || // allow "OHX" to match KOHX
      s.name.toUpperCase().includes(q) ||
      s.state === q,
  );
}
