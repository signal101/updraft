// NEXRAD site network — client fetch-bus + coverage-ring geometry +
// nearest-site math (v11 Wave 2A). The server proxies IEM's
// network.php?network=NEXRAD at /api/nexrad-sites (24-h TTL); this module's
// loadNexradNetwork() is the SINGLE shared client bus for it: the RADAR-mode
// coverage rings (LiveMap) and the press-and-hold nearest-site snap
// (Live/ComparePane) both await the same cached promise, so one network
// fetch serves every consumer. If the fetch fails the bus degrades to the
// bundled online-WSR-88D registry (nexrad-sites.ts) — same shape, no WFO.

import type { Feature, FeatureCollection, Position } from 'geojson';
import { NEXRAD_SITES } from './nexrad-sites';
import { siteById } from './radar';

export interface NexradNetSite {
  /** 4-char ICAO (K/P/T prefix) — the id the RIDGE site flow selects. */
  id4: string;
  name: string;
  /** Issuing WFO id from the network feed (null in the bundled fallback). */
  wfo: string | null;
  lon: number;
  lat: number;
}

/** WSR-88D nominal surveillance range — the coverage-ring radius. */
export const COVERAGE_RADIUS_KM = 230;
/** Ring tessellation (client-side circle approximation). */
export const COVERAGE_VERTICES = 64;

const EARTH_RADIUS_KM = 6371.0088;

/** Great-circle distance (haversine), kilometres. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Nearest site to a point by haversine. Null for an empty registry. */
export function nearestNetSite(
  sites: readonly NexradNetSite[],
  lat: number,
  lon: number,
): { site: NexradNetSite; distanceKm: number } | null {
  let best: NexradNetSite | null = null;
  let bestD = Infinity;
  for (const s of sites) {
    const d = haversineKm(lat, lon, s.lat, s.lon);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best ? { site: best, distanceKm: bestD } : null;
}

/** Destination point on a sphere from lon/lat along `bearing` (radians,
 * clockwise from north) for `distKm`. */
export function destinationPoint(lon: number, lat: number, bearing: number, distKm: number): Position {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const d = distKm / EARTH_RADIUS_KM;
  const lat1 = toRad(lat);
  const lon1 = toRad(lon);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );
  // Normalize longitude into [-180, 180].
  const norm = ((toDeg(lon2) + 540) % 360) - 180;
  return [norm, toDeg(lat2)];
}

/** Closed ring of `vertices` segments around a site (vertices + 1 positions,
 * first === last) at the given radius. */
export function circleRing(
  lon: number,
  lat: number,
  radiusKm: number = COVERAGE_RADIUS_KM,
  vertices: number = COVERAGE_VERTICES,
): Position[] {
  const ring: Position[] = [];
  for (let i = 0; i < vertices; i++) {
    ring.push(destinationPoint(lon, lat, (i / vertices) * 2 * Math.PI, radiusKm));
  }
  ring.push(ring[0]);
  return ring;
}

/** One 230 km ring LineString per site — the RADAR-mode "Site coverage
 * rings" layer payload. Ring features carry id4/name so clicking a ring
 * selects that site through the existing site flow. */
export function buildCoverageRings(
  sites: readonly NexradNetSite[],
  radiusKm: number = COVERAGE_RADIUS_KM,
  vertices: number = COVERAGE_VERTICES,
): FeatureCollection {
  const features: Feature[] = sites.map((s) => ({
    type: 'Feature',
    properties: { id4: s.id4, name: s.name, wfo: s.wfo },
    geometry: { type: 'LineString', coordinates: circleRing(s.lon, s.lat, radiusKm, vertices) },
  }));
  return { type: 'FeatureCollection', features };
}

// ------------------------------------------------------------- fetch bus

/** Normalize the IEM network payload against the bundled online-WSR-88D
 * registry: only sites the RIDGE tile flow can actually serve survive (IEM's
 * 3-letter sid is resolved to the registry's 4-char ICAO). Feature geometry
 * wins; malformed features are dropped. */
export function normalizeNetSites(fc: unknown): NexradNetSite[] {
  const features = (fc as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: NexradNetSite[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    const feat = f as { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } };
    const p = feat.properties ?? {};
    const raw = typeof p.sid === 'string' ? p.sid : typeof p.id === 'string' ? p.id : '';
    const sid = raw.trim().toUpperCase();
    if (!sid) continue;
    // Resolve to the tile-servable id4: direct hit, or prefix a 3-letter sid.
    let id4: string | null = siteById(sid) ? sid : null;
    if (!id4 && sid.length === 3) {
      for (const prefix of ['K', 'P', 'T']) {
        if (siteById(`${prefix}${sid}`)) {
          id4 = `${prefix}${sid}`;
          break;
        }
      }
    }
    if (!id4 || seen.has(id4)) continue;
    const coords = feat.geometry?.type === 'Point' ? feat.geometry.coordinates : null;
    const lon = Array.isArray(coords) ? Number(coords[0]) : NaN;
    const lat = Array.isArray(coords) ? Number(coords[1]) : NaN;
    const reg = siteById(id4);
    const finalLon = Number.isFinite(lon) && Math.abs(lon) <= 180 ? lon : reg?.lon;
    const finalLat = Number.isFinite(lat) && Math.abs(lat) <= 90 ? lat : reg?.lat;
    if (finalLon == null || finalLat == null) continue;
    seen.add(id4);
    out.push({
      id4,
      name: typeof p.sname === 'string' && p.sname.trim() ? p.sname.trim() : (reg?.name ?? id4),
      wfo: typeof p.wfo === 'string' && p.wfo.trim() ? p.wfo.trim().toUpperCase() : null,
      lon: finalLon,
      lat: finalLat,
    });
  }
  return out;
}

/** Bundled-registry fallback (same shape; WFO unknown offline). */
function bundledSites(): NexradNetSite[] {
  return NEXRAD_SITES.map((s) => ({ id4: s.id4, name: s.name, wfo: null, lon: s.lon, lat: s.lat }));
}

let bus: Promise<NexradNetSite[]> | null = null;

/** The shared client fetch-bus for the NEXRAD network payload: one in-flight
 * promise for every consumer (coverage rings + press-and-hold), degraded to
 * the bundled registry on failure, and never an empty registry. */
export function loadNexradNetwork(): Promise<NexradNetSite[]> {
  if (!bus) {
    bus = fetch('/api/nexrad-sites')
      .then((res) => {
        if (!res.ok) throw new Error(`nexrad-sites ${res.status}`);
        return res.json();
      })
      .then((json) => {
        const sites = normalizeNetSites(json);
        return sites.length > 0 ? sites : bundledSites();
      })
      .catch(() => bundledSites());
  }
  return bus;
}

/** Convenience for the press-and-hold flow: resolve the nearest tile-servable
 * site id4 to a map coordinate (null only if the registry itself is empty). */
export async function resolveNearestSiteId(lat: number, lon: number): Promise<string | null> {
  const sites = await loadNexradNetwork();
  return nearestNetSite(sites, lat, lon)?.site.id4 ?? null;
}

/** Test-only: reset the bus between specs. */
export function resetNexradNetBusForTests(): void {
  bus = null;
}
