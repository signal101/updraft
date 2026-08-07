// IEM NEXRAD network proxy — geojson/network.php?network=NEXRAD (~160 WSR-88D
// sites with lon/lat/sname/wfo). The registry changes extremely rarely, so the
// cache doctrine is long: 24-h TTL + 7-day last-good retention (same shape as
// lsr.ts, stretched). Served two ways (api-contract pattern): tRPC
// weather.nexradSites for the React data plane, and a plain Hono GET
// /api/nexrad-sites for direct GeoJSON consumers (the client fetch-bus in
// src/lib/nexrad-net.ts uses this one so the rings layer and the
// press-and-hold nearest-site snap share a single cached payload).

import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import type { NexradNetworkResponse } from "../../contracts/weather";
import { SOURCE_CONFIGS } from "./upstream";

export const NEXRAD_NETWORK_URL =
  "https://mesonet.agron.iastate.edu/geojson/network.php?network=NEXRAD";
const CACHE_TTL_MS = 24 * 60 * 60_000;
const LAST_GOOD_MS = 7 * 24 * 60 * 60_000;

let cache: { res: NexradNetworkResponse; at: number } | null = null;
let lastGood: { res: NexradNetworkResponse; at: number } | null = null;

export function parseNexradNetwork(body: string): NexradNetworkResponse["geojson"]["features"] {
  const json = JSON.parse(body) as { features?: unknown[] };
  return (Array.isArray(json.features) ? json.features : []) as NexradNetworkResponse["geojson"]["features"];
}

export async function getNexradNetwork(now: number = Date.now()): Promise<NexradNetworkResponse> {
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.res;
  const cfg = SOURCE_CONFIGS["spc-watch"]; // same IEM host, same headers/timeout
  try {
    const res = await fetch(NEXRAD_NETWORK_URL, {
      headers: { ...cfg.headers, Accept: "application/geo+json,application/json" },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`IEM network.php responded ${res.status}`);
    const out: NexradNetworkResponse = {
      fetchedAt: new Date().toISOString(),
      stale: false,
      geojson: { type: "FeatureCollection", features: parseNexradNetwork(await res.text()) },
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

/** Plain GET GeoJSON route. Register BEFORE the `/api/*` 404 catch-all in
 * api/boot.ts. */
export function registerNexradRoutes(app: Hono<{ Bindings: HttpBindings }>) {
  app.get("/api/nexrad-sites", async (c) => {
    try {
      const res = await getNexradNetwork();
      return new Response(JSON.stringify(res.geojson), {
        status: 200,
        headers: {
          "content-type": "application/geo+json",
          // The registry is near-static — let browsers/CDNs hold it an hour.
          "cache-control": "public, max-age=3600",
          ...(res.stale ? { "x-updraft-stale": "1" } : {}),
        },
      });
    } catch {
      return c.json({ error: "nexrad network unavailable" }, 502);
    }
  });
}

/** Test-only: clear the module-level cache/last-good between specs. */
export function resetNexradCacheForTests(): void {
  cache = null;
  lastGood = null;
}
