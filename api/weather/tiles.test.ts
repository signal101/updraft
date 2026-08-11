import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";
import {
  TTL_404_SEC,
  TTL_CURRENT_DEFAULT_SEC,
  TTL_IMMUTABLE_RETAIN_MS,
  TTL_IMMUTABLE_SERVE_SEC,
  buildUpstreamTileUrl,
  createTileProxy,
  latToTileY,
  lonToTileX,
  parseUpstreamMaxAge,
  registerTileRoutes,
  ridgeWarmPlan,
  startRidgeWarmer,
  tileTtlPolicy,
  uscompWarmStamps,
} from "./tiles";
import type { TileProxy, UpstreamTile } from "./tiles";

// ------------------------------------------------------------ URL allow-list

describe("buildUpstreamTileUrl", () => {
  it("maps a timestamped USCOMP mosaic frame to the IEM ridge endpoint", () => {
    const r = buildUpstreamTileUrl("ridge/USCOMP-N0Q-202608040230/3/2/4.png");
    expect(r).toEqual({
      url: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-202608040230/3/2/4.png",
      kind: "ridge",
      timestamped: true,
    });
  });

  it("maps a site RIDGE latest-scan token and static IEM products", () => {
    expect(buildUpstreamTileUrl("ridge/KOHX-N0U-0/5/9/12.png")?.url).toBe(
      "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::KOHX-N0U-0/5/9/12.png",
    );
    expect(buildUpstreamTileUrl("ridge/nexrad-eet/4/3/6.png")?.url).toBe(
      "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-eet/4/3/6.png",
    );
    expect(buildUpstreamTileUrl("ridge/q2-hsr/4/3/6.png")?.timestamped).toBe(false);
  });

  it("maps sat latest + timestamped frames and the GLM product", () => {
    expect(buildUpstreamTileUrl("sat/G19-ABI-CONUS-geo-color/3/2/4.png")?.url).toBe(
      "https://realearth.ssec.wisc.edu/tiles/G19-ABI-CONUS-geo-color/3/2/4.png",
    );
    const stamped = buildUpstreamTileUrl("sat/G18-ABI-MESO1-BAND13/20260804/023000/5/9/12.png");
    expect(stamped?.url).toBe(
      "https://realearth.ssec.wisc.edu/tiles/G18-ABI-MESO1-BAND13/20260804/023000/5/9/12.png",
    );
    expect(stamped?.timestamped).toBe(true);
    expect(buildUpstreamTileUrl("glm/3/2/4.png")?.url).toBe(
      "https://realearth.ssec.wisc.edu/tiles/GOESEastGLMFEDRadC/3/2/4.png",
    );
  });

  it("rejects open-proxy attempts and malformed paths", () => {
    // Host override / traversal attempts.
    expect(buildUpstreamTileUrl("ridge/../../etc/passwd/3/2/4.png")).toBeNull();
    expect(buildUpstreamTileUrl("ridge/https:%2F%2Fevil.example/3/2/4.png")).toBeNull();
    // Unknown kind.
    expect(buildUpstreamTileUrl("hrrr/USCOMP-N0Q-202608040230/3/2/4.png")).toBeNull();
    // Unknown / frozen RealEarth products (HRRR must never proxy here).
    expect(buildUpstreamTileUrl("sat/HRRR-SFC-refc/3/2/4.png")).toBeNull();
    // Unsupported radar products and fake site recency indexes.
    expect(buildUpstreamTileUrl("ridge/KOHX-N0Q-3/3/2/4.png")).toBeNull();
    expect(buildUpstreamTileUrl("ridge/USCOMP-N0Q-not-a-stamp/3/2/4.png")).toBeNull();
    expect(buildUpstreamTileUrl("ridge/q2-p96h/3/2/4.png")).toBeNull();
  });

  it("rejects out-of-range tile coordinates and bad stamp shapes", () => {
    expect(buildUpstreamTileUrl("ridge/USCOMP-N0Q-202608040230/19/2/4.png")).toBeNull(); // z>18
    expect(buildUpstreamTileUrl("ridge/USCOMP-N0Q-202608040230/3/8/4.png")).toBeNull(); // x≥2^z
    expect(buildUpstreamTileUrl("ridge/USCOMP-N0Q-202608040230/3/2/-1.png")).toBeNull();
    expect(buildUpstreamTileUrl("sat/G19-ABI-CONUS-geo-color/2026/023000/3/2/4.png")).toBeNull();
    expect(buildUpstreamTileUrl("glm/3/2/4/extra.png")).toBeNull();
    expect(buildUpstreamTileUrl("ridge/USCOMP-N0Q-202608040230/3/2/4.jpg")).toBeNull();
  });
});

// ----------------------------------------------------------------- TTL policy

describe("tileTtlPolicy", () => {
  it("treats timestamped historical frames as immutable (24h serve / 7d retain)", () => {
    const ttl = tileTtlPolicy({ status: 200, timestamped: true, upstreamMaxAgeSec: 300 });
    expect(ttl.immutable).toBe(true);
    expect(ttl.serveMaxAgeSec).toBe(TTL_IMMUTABLE_SERVE_SEC);
    expect(ttl.retainMs).toBe(TTL_IMMUTABLE_RETAIN_MS);
  });

  it("respects the upstream Cache-Control max-age on current frames", () => {
    const ttl = tileTtlPolicy({ status: 200, timestamped: false, upstreamMaxAgeSec: 300 });
    expect(ttl.immutable).toBe(false);
    expect(ttl.serveMaxAgeSec).toBe(300);
    expect(ttl.retainMs).toBeGreaterThan(300_000); // stale-serve grace window
  });

  it("defaults current frames to 5 min when upstream sends no max-age", () => {
    const ttl = tileTtlPolicy({ status: 200, timestamped: false, upstreamMaxAgeSec: null });
    expect(ttl.serveMaxAgeSec).toBe(TTL_CURRENT_DEFAULT_SEC);
  });

  it("caches 404s for 60 s regardless of frame kind", () => {
    const a = tileTtlPolicy({ status: 404, timestamped: true, upstreamMaxAgeSec: null });
    const b = tileTtlPolicy({ status: 404, timestamped: false, upstreamMaxAgeSec: 300 });
    expect(a.serveMaxAgeSec).toBe(TTL_404_SEC);
    expect(b.serveMaxAgeSec).toBe(TTL_404_SEC);
    expect(a.immutable).toBe(false);
  });
});

describe("parseUpstreamMaxAge", () => {
  it("pulls max-age seconds out of Cache-Control", () => {
    expect(parseUpstreamMaxAge("public, max-age=300")).toBe(300);
    expect(parseUpstreamMaxAge("max-age=60, must-revalidate")).toBe(60);
    expect(parseUpstreamMaxAge("no-store")).toBeNull();
    expect(parseUpstreamMaxAge(null)).toBeNull();
  });
});

// ------------------------------------------------------ proxy behavior (HTTP)

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function makeApp(fetchImpl: typeof fetch, dir: string | null) {
  const proxy = createTileProxy({ fetchImpl, dir });
  const app = new Hono();
  registerTileRoutes(app as never, proxy);
  return app;
}

describe("tile proxy routes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "updraft-tile-test-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("rejects non-allow-listed paths, never proxying them", async () => {
    let calls = 0;
    const app = makeApp(async () => {
      calls++;
      return new Response(PNG_BYTES, { status: 200 });
    }, dir);
    // Within-route rejections are an explicit 400…
    expect((await app.request("/api/tiles/hrrr/USCOMP-N0Q-202608040230/3/2/4.png")).status).toBe(400);
    expect((await app.request("/api/tiles/ridge/KOHX-N0Q-3/3/2/4.png")).status).toBe(400);
    // …while ../ traversal is normalized away by URL parsing before it can
    // reach the handler at all (404 from the router). Either way: no fetch.
    const traversal = await app.request("/api/tiles/ridge/../../etc/3/2/4.png");
    expect([400, 404]).toContain(traversal.status);
    expect(calls).toBe(0);
  });

  it("fetches upstream once, then serves the cache with CORS + max-age", async () => {
    let calls = 0;
    const app = makeApp(async () => {
      calls++;
      return new Response(PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png", "cache-control": "public, max-age=300" },
      });
    }, dir);
    const url = "/api/tiles/ridge/USCOMP-N0Q-202608040230/3/2/4.png";
    const a = await app.request(url);
    expect(a.status).toBe(200);
    expect(a.headers.get("access-control-allow-origin")).toBe("*");
    expect(a.headers.get("cache-control")).toContain("public, max-age=");
    expect(a.headers.get("cache-control")).toContain("immutable"); // timestamped frame
    expect(a.headers.get("x-updraft-cache")).toBe("origin");
    const b = await app.request(url);
    expect(b.status).toBe(200);
    expect(calls).toBe(1); // second hit came from cache
    expect(["mem", "disk"]).toContain(b.headers.get("x-updraft-cache"));
    // v14 Wave 8: weak ETag — conditional revalidation of the same cached
    // tile costs a 304 (no body) instead of a full re-serve.
    const etag = b.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    const cond = await app.request(url, { headers: { "if-none-match": etag! } });
    expect(cond.status).toBe(304);
    expect(cond.headers.get("etag")).toBe(etag);
    expect(calls).toBe(1); // a 304 never touches upstream
  });

  it("dedups parallel in-flight requests for the same tile", async () => {
    let calls = 0;
    const app = makeApp(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(PNG_BYTES, { status: 200, headers: { "content-type": "image/png" } });
    }, null);
    const url = "/api/tiles/glm/3/2/4.png";
    const [a, b, c] = await Promise.all([app.request(url), app.request(url), app.request(url)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(c.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("caches upstream 404s for 60 s (no refetch, no storm)", async () => {
    let calls = 0;
    const app = makeApp(async () => {
      calls++;
      return new Response("not found", { status: 404 });
    }, null);
    const url = "/api/tiles/sat/G19-ABI-CONUS-geo-color/20260101/000000/3/2/4.png";
    const a = await app.request(url);
    expect(a.status).toBe(404);
    expect(a.headers.get("cache-control")).toContain(`max-age=${TTL_404_SEC}`);
    const b = await app.request(url);
    expect(b.status).toBe(404);
    expect(calls).toBe(1);
  });

  it("serves stale on upstream failure, 502 when nothing is cached", async () => {
    let now = 1_000_000_000;
    let fail = false;
    const fetchImpl = (async () => {
      if (fail) throw new Error("upstream down");
      return new Response(PNG_BYTES, { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const proxy = createTileProxy({ fetchImpl, dir: null, now: () => now });
    const app = new Hono();
    registerTileRoutes(app as never, proxy);
    const url = "/api/tiles/glm/4/3/6.png";
    expect((await app.request(url)).status).toBe(200);
    // Past the 300 s fresh window but inside the 30 min stale grace: a dead
    // upstream must still produce the cached tile, flagged stale — never 502.
    now += 400_000;
    fail = true;
    const stale = await app.request(url);
    expect(stale.status).toBe(200);
    expect(stale.headers.get("x-updraft-cache")).toBe("stale");
    expect(stale.headers.get("x-updraft-stale")).toBe("1");
    // A never-cached tile with a dead upstream is an honest 502.
    const miss = await app.request("/api/tiles/glm/5/9/12.png");
    expect(miss.status).toBe(502);
  });

  it("retries a transient upstream failure once before ever 502ing (v13 Wave 3G)", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      if (calls === 1) return new Response("blast", { status: 500 });
      return new Response(PNG_BYTES, { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const proxy = createTileProxy({ fetchImpl, dir: null, retryDelayMs: 0 });
    const app = new Hono();
    registerTileRoutes(app as never, proxy);
    // A single transient 5xx on a never-cached tile must heal on the retry —
    // the client sees a tile, not a 502 hole in the mosaic loop.
    const res = await app.request("/api/tiles/glm/4/3/6.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-updraft-cache")).toBe("origin");
    expect(calls).toBe(2);
  });

  it("502s only after ALL upstream attempts fail", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new Error("upstream down");
    }) as typeof fetch;
    const proxy = createTileProxy({ fetchImpl, dir: null, retryDelayMs: 0, attempts: 3 });
    const app = new Hono();
    registerTileRoutes(app as never, proxy);
    const res = await app.request("/api/tiles/glm/6/1/2.png");
    expect(res.status).toBe(502);
    expect(calls).toBe(3);
  });

  it("caches IEM's ~334 B empty-coverage tiles like any other valid tile", async () => {
    let calls = 0;
    const empty = new Uint8Array(334).fill(1);
    const app = makeApp(async () => {
      calls++;
      return new Response(empty, { status: 200, headers: { "content-type": "image/png" } });
    }, null);
    const url = "/api/tiles/ridge/KOHX-N0Q-0/6/18/25.png";
    expect((await app.request(url)).status).toBe(200);
    const res = await app.request(url);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(334);
    expect(calls).toBe(1);
  });
});

// ------------------------------------------------- ridge background warmer
// v14 Wave 4 — the server pre-heats the latest USCOMP mosaic frames so the
// first user never pays cold IEM latency (measured 2.9–3.9 s/tile).

describe("ridge warmer (v14 Wave 4)", () => {
  const T0 = Date.UTC(2026, 7, 5, 12, 3, 47); // mid-5-min-bucket

  it("slippy math: CONUS corners land inside the expected grid", () => {
    // Known reference: z3 CONUS spans x 1..2, y 2..3.
    expect(lonToTileX(-125, 3)).toBe(1);
    expect(lonToTileX(-66, 3)).toBe(2);
    expect(latToTileY(50, 3)).toBe(2);
    expect(latToTileY(24, 3)).toBe(3);
    // y grows southward.
    expect(latToTileY(24, 6)).toBeGreaterThan(latToTileY(50, 6));
  });

  it("warm stamps: newest COMPLETED 5-min frames behind IEM build lag, newest first", () => {
    const stamps = uscompWarmStamps(T0, 3);
    // 12:03:47 → floor 12:00 → minus TWO steps (IEM build-lag guard) → 11:50.
    expect(stamps).toEqual(["202608051150", "202608051145", "202608051140"]);
  });

  it("plan: deep zooms for the 2 newest frames, loop zooms for the rest", () => {
    const plan = ridgeWarmPlan(T0);
    expect(plan.length).toBeGreaterThan(0);
    const byFrame = new Map<string, Set<number>>();
    for (const t of plan) {
      const m = /USCOMP-N0Q-(\d{12})\/(\d+)\//.exec(t.url)!;
      if (!byFrame.has(m[1])) byFrame.set(m[1], new Set());
      byFrame.get(m[1])!.add(Number(m[2]));
      expect(t.kind).toBe("ridge");
      expect(t.timestamped).toBe(true);
      // Every planned URL passes the route's own allow-list.
      const suffix = t.url.replace(
        "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::",
        "ridge/",
      );
      expect(buildUpstreamTileUrl(suffix)?.url).toBe(t.url);
    }
    const stamps = uscompWarmStamps(T0);
    // The 1H window keeps its exact v14 Wave 4B tiers, leading the plan.
    expect([...byFrame.keys()].slice(0, 12)).toEqual(stamps);
    expect(stamps.length).toBe(12); // the full 1H loop
    expect([...byFrame.get(stamps[0])!].sort()).toEqual([3, 4, 5, 6]);
    expect([...byFrame.get(stamps[1])!].sort()).toEqual([3, 4, 5, 6]);
    expect([...byFrame.get(stamps[2])!].sort()).toEqual([4, 5]);
    expect([...byFrame.get(stamps[11])!].sort()).toEqual([4, 5]);

    // v14 Wave 7 speed: 3H (18 @10-min) + 6H (24 @15-min) playlist stamps
    // ride the same plan so extended loops never hit cold origin.
    const stamps3h = uscompWarmStamps(T0, 18, 10);
    const stamps6h = uscompWarmStamps(T0, 24, 15);
    expect(stamps3h[17]).toBe("202608050900"); // latest 11:50 − 170 min
    expect(stamps6h[23]).toBe("202608050605"); // latest 11:50 − 345 min
    // Oldest 3H stamp is beyond the 1H window → full loop-zoom tier.
    expect([...byFrame.get(stamps3h[17])!].sort()).toEqual([4, 5]);
    // Oldest 6H stamp warms at the coarsest loop zoom only.
    expect([...byFrame.get(stamps6h[23])!].sort()).toEqual([4]);
    // Overlap dedup: 10-min-stride stamps inside the 1H window add nothing.
    expect([...byFrame.get(stamps3h[0])!].sort()).toEqual([3, 4, 5, 6]);

    // Deterministic size: 608 (1H) + 3H extra 12 frames×36 + 6H extra
    // 16 frames×8 = 608 + 432 + 128 = 1168.
    expect(plan.length).toBe(1168);
  });

  it("warmer pulls the whole plan through the proxy and swallows failures", async () => {
    const seen: string[] = [];
    const proxy: TileProxy = {
      get: async (t: UpstreamTile) => {
        seen.push(t.url);
        if (seen.length === 7) throw new Error("boom"); // must not kill the pass
        return null;
      },
    };
    const warmer = startRidgeWarmer(proxy, { now: () => T0, intervalMs: 60_000, concurrency: 8 });
    const want = ridgeWarmPlan(T0).length;
    for (let i = 0; i < 400 && seen.length < want; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    warmer.stop();
    expect(seen.length).toBe(want);
    expect(new Set(seen).size).toBe(want); // no duplicates
  });

  it("never overlaps passes and re-warms on the interval", async () => {
    // Each STARTED pass calls now() exactly once (skipped ticks return
    // before the plan build) — counting now() calls = counting passes.
    let planBuilds = 0;
    const nowSpy = () => {
      planBuilds++;
      return T0;
    };
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let gated = true;
    const proxy: TileProxy = {
      get: async () => {
        calls++;
        if (gated && calls === 1) await gate; // freeze pass #1 on its first tile
        return null;
      },
    };
    const warmer = startRidgeWarmer(proxy, { now: nowSpy, intervalMs: 20, concurrency: 1 });
    await new Promise((r) => setTimeout(r, 120)); // ≥5 interval ticks
    expect(planBuilds).toBe(1); // every tick while running was SKIPPED
    expect(calls).toBe(1);
    gated = false;
    release();
    await new Promise((r) => setTimeout(r, 200)); // drain pass #1 + more ticks
    warmer.stop();
    expect(planBuilds).toBeGreaterThanOrEqual(2); // the interval re-warms
    expect(calls % ridgeWarmPlan(T0).length).toBe(0); // passes ran sequentially to completion
  });
});
