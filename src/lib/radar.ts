// Radar source registry — every radar layer the Live map can show, as a
// discriminated union with URL builders, labels/units/legend stops, and
// URL-param (de)serialization (`radar=national:n0q` | `radar=site:KOHX:N0U`).
//
// Tile endpoints (IEM TMS, all verified live 2026-08):
//   national USCOMP N0Q mosaic  ridge::USCOMP-N0Q-{stamp}   (loop, via map-utils)
//   national echo tops          nexrad-eet/{z}/{x}/{y}.png  (static latest)
//   MRMS Q2 precip              q2-n1p | q2-hsr | q2-p24h   (static latest)
//   single-site RIDGE           ridge::{SITE}-{PRODUCT}-0   (-0 = latest scan)
// Only N0Q/N0B/N0U/N0S/NET are served for single sites — everything else 503s.

import { NEXRAD_SITES } from './nexrad-sites';
import type { NexradSite } from './nexrad-sites';

export const IEM_TILE = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';

export const NATIONAL_PRODUCTS = ['n0q', 'eet', 'q2-n1p', 'q2-hsr', 'q2-p24h'] as const;
export type NationalProduct = (typeof NATIONAL_PRODUCTS)[number];

export const SITE_PRODUCTS = ['N0Q', 'N0B', 'N0U', 'N0S', 'NET'] as const;
export type SiteProduct = (typeof SITE_PRODUCTS)[number];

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
};

export const SITE_PRODUCT_META: Record<SiteProduct, RadarProductMeta> = {
  N0Q: { label: 'N0Q reflectivity', sub: 'Super-res base reflectivity', unit: 'dBZ', legend: DBZ_LEGEND, loop: false },
  N0B: { label: 'N0B base reflectivity', sub: 'Legacy-resolution base reflectivity', unit: 'dBZ', legend: DBZ_LEGEND, loop: false },
  N0U: { label: 'N0U velocity', sub: 'Base velocity · inbound green / outbound red', unit: 'kt', legend: VEL_LEGEND, loop: false },
  N0S: { label: 'N0S storm-relative velocity', sub: 'Velocity with storm motion removed', unit: 'kt', legend: VEL_LEGEND, loop: false },
  NET: { label: 'NET echo tops', sub: 'Echo tops · storm top height', unit: 'kft', legend: EET_LEGEND, loop: false },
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
    return `${IEM_TILE}/ridge::USCOMP-N0Q-${stamp}/{z}/{x}/{y}.png`;
  }
  if (product === 'eet') return `${IEM_TILE}/nexrad-eet/{z}/{x}/{y}.png`;
  return `${IEM_TILE}/${product}/{z}/{x}/{y}.png`; // q2-n1p | q2-hsr | q2-p24h
}

/** Single-site RIDGE tile URL — `-0` is IEM's "latest scan" index. */
export function siteTileUrl(site: string, product: SiteProduct): string {
  return `${IEM_TILE}/ridge::${site.toUpperCase()}-${product}-0/{z}/{x}/{y}.png`;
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
    const product = parts[2].toUpperCase();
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
