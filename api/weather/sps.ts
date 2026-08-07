// Special Weather Statements (SPS) proxy — IEM sps.geojson (v14 Wave 7; the
// user explicitly asked for SPS inclusion). IEM carries the SPS polygons the
// NWS alerts API also serves, PLUS the convenience attributes the card wants:
// href (full text via the CORS-open nwstext API), wfo, issue/expire,
// max_hail_size, max_wind_gust. An EMPTY FeatureCollection is a perfectly
// valid state; only transport/parse failures engage the last-good fallback.
// Cache doctrine mirrors spcmcd.ts: 2-min TTL (SPS are short-fuse products)
// + 30-min last-good retention.

import type { SpsResponse } from "../../contracts/weather";
import { SOURCE_CONFIGS } from "./upstream";

export const SPS_URL = "https://mesonet.agron.iastate.edu/geojson/sps.geojson";
const CACHE_TTL_MS = 2 * 60_000;
const LAST_GOOD_MS = 30 * 60_000;

let cache: { res: SpsResponse; at: number } | null = null;
let lastGood: { res: SpsResponse; at: number } | null = null;

/** Test hook — module-level caches must not leak between cases. */
export function resetSpsCacheForTests(): void {
  cache = null;
  lastGood = null;
}

export function parseSps(body: string): SpsResponse["geojson"]["features"] {
  const json = JSON.parse(body) as { features?: unknown[] };
  return (Array.isArray(json.features) ? json.features : []) as SpsResponse["geojson"]["features"];
}

export async function getSps(): Promise<SpsResponse> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.res;
  const cfg = SOURCE_CONFIGS["spc-watch"];
  try {
    const res = await fetch(SPS_URL, {
      headers: { ...cfg.headers, Accept: "application/geo+json,application/json" },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`IEM sps responded ${res.status}`);
    const out: SpsResponse = {
      fetchedAt: new Date().toISOString(),
      stale: false,
      geojson: { type: "FeatureCollection", features: parseSps(await res.text()) },
    };
    cache = { res: out, at: now };
    lastGood = { res: out, at: now };
    return out;
  } catch (err) {
    if (lastGood && now - lastGood.at < LAST_GOOD_MS) {
      return { ...lastGood.res, stale: true };
    }
    throw err;
  }
}
