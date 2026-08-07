// RealEarth (SSEC/CIMSS) satellite times proxy — /api/times?products=<id>.
// Normalizes the upstream body ({ "<id>": ["YYYYMMDD.HHMMSS", …] }) to
// { stamp, label } frames for the SATELLITE-mode loop. Cache doctrine mirrors
// lsr.ts but with a 5-min TTL (CONUS scans arrive every 5–10 min): 5-min TTL
// + 60-min last-good retention with a stale flag. Served two ways
// (api-contract pattern): tRPC satellite.times for the React data plane, and
// a plain Hono GET /api/sat/times for direct consumers.
// RealEarth is used for SATELLITE IMAGERY ONLY — its HRRR/RAP model products
// are frozen and must never back the model overlay.

import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { z } from "zod";
import type { SatTimesResponse } from "../../contracts/weather";
import { parseSatTimes, satTimesApiUrl } from "../../src/lib/satellite";
import { createRouter, publicQuery } from "../middleware";
import { USER_AGENT } from "./upstream";

const CACHE_TTL_MS = 5 * 60_000;
const LAST_GOOD_MS = 60 * 60_000;
const TIMEOUT_MS = 8000;

// G19/G18 ABI products (any sector/product token) + the GLM FED product.
const PRODUCT_RE = /^(G1[89]-ABI-(CONUS|FD|MESO[12])-[A-Za-z0-9-]{1,40}|GOESEastGLMFEDRadC)$/;
export const productInput = z.string().regex(PRODUCT_RE);

const cache = new Map<string, { res: SatTimesResponse & { ok: true }; at: number }>();
const lastGood = new Map<string, { res: SatTimesResponse & { ok: true }; at: number }>();

export async function getSatTimes(product: string, now: number = Date.now()): Promise<SatTimesResponse> {
  if (!PRODUCT_RE.test(product)) return { ok: false, product, reason: "unknown product" };
  const hit = cache.get(product);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.res;
  try {
    const res = await fetch(satTimesApiUrl(product), {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`RealEarth /api/times responded ${res.status}`);
    const frames = parseSatTimes(await res.json(), product);
    if (frames.length === 0) throw new Error("RealEarth /api/times returned no frames");
    const out: SatTimesResponse & { ok: true } = {
      ok: true,
      product,
      fetchedAt: new Date().toISOString(),
      stale: false,
      frames,
    };
    cache.set(product, { res: out, at: now });
    lastGood.set(product, { res: out, at: now });
    return out;
  } catch (err) {
    const good = lastGood.get(product);
    if (good && now - good.at < LAST_GOOD_MS) {
      return { ...good.res, stale: true };
    }
    return { ok: false, product, reason: err instanceof Error ? err.message : "satellite times unavailable" };
  }
}

export const satelliteRouter = createRouter({
  times: publicQuery.input(z.object({ product: productInput })).query(({ input }) => getSatTimes(input.product)),
});

/** Plain GET route. Register BEFORE the `/api/*` 404 catch-all in api/boot.ts. */
export function registerSatRoutes(app: Hono<{ Bindings: HttpBindings }>) {
  app.get("/api/sat/times", async (c) => {
    const product = c.req.query("product") ?? "";
    if (!PRODUCT_RE.test(product)) return c.json({ error: "bad product" }, 400);
    const res = await getSatTimes(product);
    if (!res.ok) return c.json({ error: "satellite times unavailable", reason: res.reason }, 502);
    return new Response(JSON.stringify(res), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=120",
        ...(res.stale ? { "x-updraft-stale": "1" } : {}),
      },
    });
  });
}

/** Test-only: clear the module-level caches between specs. */
export function resetSatCacheForTests(): void {
  cache.clear();
  lastGood.clear();
}
