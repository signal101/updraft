// SPC Mesoscale Discussions proxy — IEM spc_mcd.geojson. An EMPTY
// FeatureCollection is a perfectly valid state (no active MCDs most of the
// time); only transport/parse failures engage the last-good fallback.
// Cache doctrine mirrors spcwatch.ts: 5-min TTL + 30-min last-good retention.

import type { SpcMcdResponse } from "../../contracts/weather";
import { SOURCE_CONFIGS } from "./upstream";

export const SPC_MCD_URL = "https://mesonet.agron.iastate.edu/api/1/nws/spc_mcd.geojson";
const CACHE_TTL_MS = 5 * 60_000;
const LAST_GOOD_MS = 30 * 60_000;

let cache: { res: SpcMcdResponse; at: number } | null = null;
let lastGood: { res: SpcMcdResponse; at: number } | null = null;

export function parseMcd(body: string): SpcMcdResponse["geojson"]["features"] {
  const json = JSON.parse(body) as { features?: unknown[] };
  return (Array.isArray(json.features) ? json.features : []) as SpcMcdResponse["geojson"]["features"];
}

export async function getSpcMcd(): Promise<SpcMcdResponse> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.res;
  const cfg = SOURCE_CONFIGS["spc-watch"];
  try {
    const res = await fetch(SPC_MCD_URL, {
      headers: { ...cfg.headers, Accept: "application/geo+json,application/json" },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`IEM spc_mcd responded ${res.status}`);
    const out: SpcMcdResponse = {
      fetchedAt: new Date().toISOString(),
      stale: false,
      geojson: { type: "FeatureCollection", features: parseMcd(await res.text()) },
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
