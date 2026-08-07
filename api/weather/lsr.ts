// IEM Local Storm Reports proxy — lsr.geojson?hours=24. An EMPTY
// FeatureCollection is a valid state (quiet days); only transport/parse
// failures engage the last-good fallback. Cache doctrine mirrors spcmcd.ts:
// 10-min TTL + 60-min last-good retention.
// Served two ways (api-contract pattern): tRPC weather.lsr for the React data
// plane, and a plain Hono GET /api/lsr for direct GeoJSON consumers.

import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import type { LsrResponse } from "../../contracts/weather";
import { SOURCE_CONFIGS } from "./upstream";

export const LSR_URL = "https://mesonet.agron.iastate.edu/geojson/lsr.geojson?hours=24";
const CACHE_TTL_MS = 10 * 60_000;
const LAST_GOOD_MS = 60 * 60_000;

let cache: { res: LsrResponse; at: number } | null = null;
let lastGood: { res: LsrResponse; at: number } | null = null;

export function parseLsr(body: string): LsrResponse["geojson"]["features"] {
  const json = JSON.parse(body) as { features?: unknown[] };
  return (Array.isArray(json.features) ? json.features : []) as LsrResponse["geojson"]["features"];
}

export async function getLsr(now: number = Date.now()): Promise<LsrResponse> {
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.res;
  const cfg = SOURCE_CONFIGS["spc-watch"]; // same IEM host, same headers/timeout
  try {
    const res = await fetch(LSR_URL, {
      headers: { ...cfg.headers, Accept: "application/geo+json,application/json" },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`IEM lsr.geojson responded ${res.status}`);
    const out: LsrResponse = {
      fetchedAt: new Date().toISOString(),
      stale: false,
      geojson: { type: "FeatureCollection", features: parseLsr(await res.text()) },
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
export function registerLsrRoutes(app: Hono<{ Bindings: HttpBindings }>) {
  app.get("/api/lsr", async (c) => {
    try {
      const res = await getLsr();
      return new Response(JSON.stringify(res.geojson), {
        status: 200,
        headers: {
          "content-type": "application/geo+json",
          "cache-control": "public, max-age=300",
          ...(res.stale ? { "x-updraft-stale": "1" } : {}),
        },
      });
    } catch {
      return c.json({ error: "lsr unavailable" }, 502);
    }
  });
}

/** Test-only: clear the module-level cache/last-good between specs. */
export function resetLsrCacheForTests(): void {
  cache = null;
  lastGood = null;
}
