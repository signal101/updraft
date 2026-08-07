// UGC zone join — zone-based NWS alerts carry geometry:null plus a
// properties.geocode.UGC array (["NJC013","NJZ019"]). IEM serves per-state
// zone/county polygons at /api/1/nws/ugcs.geojson?state=XX; we join UGC code
// → geometry so Flash Flood Warnings etc. render on the map.
// Cache: per-state 24h TTL with a last-good stale fallback (same doctrine as
// spcwatch.ts). Graceful: any IEM failure leaves the alert list untouched —
// unmatched alerts are returned with geometry still null.

import type { AlertFeature } from "../../contracts/weather";
import { SOURCE_CONFIGS } from "./upstream";

export const UGC_GEOJSON_URL = "https://mesonet.agron.iastate.edu/api/1/nws/ugcs.geojson";
const CACHE_TTL_MS = 24 * 60 * 60_000; // zones change ~never
const LAST_GOOD_MS = 7 * 24 * 60 * 60_000;

type Geometry = Record<string, unknown>;
type ZoneMap = Map<string, Geometry>; // UGC code → geometry

interface StateCacheEntry {
  zones: ZoneMap;
  at: number;
}

const cache = new Map<string, StateCacheEntry>();
const lastGood = new Map<string, StateCacheEntry>();
// De-duplicate concurrent fetches for the same state.
const inflight = new Map<string, Promise<ZoneMap | null>>();

export function ugcStateUrl(state: string): string {
  return `${UGC_GEOJSON_URL}?state=${encodeURIComponent(state.toUpperCase())}`;
}

/** UGC code ("NJC013") → 2-letter state prefix ("NJ"); null when malformed. */
export function ugcStatePrefix(code: unknown): string | null {
  if (typeof code !== "string" || code.length < 3) return null;
  const prefix = code.slice(0, 2).toUpperCase();
  return /^[A-Z]{2}$/.test(prefix) ? prefix : null;
}

function parseZones(body: string): ZoneMap {
  const json = JSON.parse(body) as { features?: Array<{ properties?: { ugc?: unknown }; geometry?: unknown }> };
  const zones: ZoneMap = new Map();
  for (const f of json.features ?? []) {
    const ugc = f?.properties?.ugc;
    if (typeof ugc === "string" && f.geometry != null) {
      zones.set(ugc, f.geometry as Geometry);
    }
  }
  return zones;
}

async function fetchState(state: string): Promise<ZoneMap | null> {
  const now = Date.now();
  const hit = cache.get(state);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.zones;
  const pending = inflight.get(state);
  if (pending) return pending;

  const cfg = SOURCE_CONFIGS["nws-alerts"];
  const req = (async (): Promise<ZoneMap | null> => {
    try {
      const res = await fetch(ugcStateUrl(state), {
        headers: { ...cfg.headers, Accept: "application/geo+json,application/json" },
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      if (!res.ok) throw new Error(`IEM ugcs responded ${res.status} for ${state}`);
      const zones = parseZones(await res.text());
      const entry = { zones, at: Date.now() };
      cache.set(state, entry);
      lastGood.set(state, entry);
      return zones;
    } catch {
      const good = lastGood.get(state);
      if (good && Date.now() - good.at < LAST_GOOD_MS) {
        cache.set(state, good); // serve stale until TTL re-check
        return good.zones;
      }
      return null; // graceful: caller keeps the alerts, minus geometry
    } finally {
      inflight.delete(state);
    }
  })();
  inflight.set(state, req);
  return req;
}

/** Merge matched zone geometries into one geometry (MultiPolygon when >1). */
function mergeGeometries(geoms: Geometry[]): Geometry | null {
  if (geoms.length === 0) return null;
  if (geoms.length === 1) return geoms[0];
  const polys: unknown[] = [];
  for (const g of geoms) {
    if (g.type === "Polygon" && Array.isArray(g.coordinates)) polys.push(g.coordinates);
    else if (g.type === "MultiPolygon" && Array.isArray(g.coordinates)) polys.push(...(g.coordinates as unknown[]));
  }
  if (polys.length === 0) return geoms[0];
  if (polys.length === 1) return { type: "Polygon", coordinates: polys[0] };
  return { type: "MultiPolygon", coordinates: polys };
}

/**
 * Join geometry:null alerts to IEM UGC zone polygons. Batched: distinct state
 * prefixes across all unmatched alerts are fetched once each, in parallel.
 * Joined features get `properties.zoneJoined: true`. Never throws and never
 * drops an alert.
 */
export async function joinUgcZones(features: AlertFeature[]): Promise<AlertFeature[]> {
  const want = new Map<string, Set<string>>(); // state → ugc codes needed
  for (const f of features) {
    if (f == null || f.geometry != null) continue;
    for (const code of f.properties?.geocode?.UGC ?? []) {
      const state = ugcStatePrefix(code);
      if (!state) continue;
      let set = want.get(state);
      if (!set) want.set(state, (set = new Set()));
      set.add(code.toUpperCase());
    }
  }
  if (want.size === 0) return features;

  const states = [...want.keys()];
  const zoneMaps = await Promise.all(states.map((s) => fetchState(s)));
  const lookup = new Map<string, Geometry>();
  states.forEach((state, i) => {
    const zones = zoneMaps[i];
    if (!zones) return;
    for (const code of want.get(state) ?? []) {
      const g = zones.get(code);
      if (g) lookup.set(code, g);
    }
  });
  if (lookup.size === 0) return features;

  return features.map((f) => {
    if (f == null || f.geometry != null) return f;
    const geoms: Geometry[] = [];
    const seen = new Set<string>();
    for (const code of f.properties?.geocode?.UGC ?? []) {
      const key = typeof code === "string" ? code.toUpperCase() : "";
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const g = lookup.get(key);
      if (g) geoms.push(g);
    }
    const geometry = mergeGeometries(geoms);
    if (!geometry) return f;
    return { ...f, geometry, properties: { ...f.properties, zoneJoined: true } };
  });
}
