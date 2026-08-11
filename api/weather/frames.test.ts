// Frame proxy/route/warmer tests (v14 Wave 6). The behaviors that matter:
// bucket-keyed freshness (roll = exactly one refetch), stale fallback on
// upstream failure, in-flight dedup, strict path validation, and a warm
// plan that covers exactly the 150 frames the client can request.

import { describe, expect, it, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import {
  createFrameProxy,
  frameFreshMaxAgeSec,
  frameKey,
  frameWarmPlan,
  registerFrameRoutes,
  startFrameWarmer,
} from "./frames";
import { FRAME_OFFSETS, FRAME_REGIONS, FRAME_TTL_MS, frameCacheBucket } from "../../src/lib/frames";

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xaa]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xbb]);

/** A moment 5 s into an absolute bucket. */
const T0 = Math.floor(1_800_000_000_000 / FRAME_TTL_MS) * FRAME_TTL_MS + 5_000;

function makeApp(
  fetchImpl: typeof fetch,
  dir: string | null,
  now?: () => number,
) {
  const proxy = createFrameProxy({ fetchImpl, dir, now, retryDelayMs: 0 });
  const app = new Hono();
  registerFrameRoutes(app as never, proxy, now);
  return { app, proxy };
}

const ok = (body: Uint8Array = PNG_A) =>
  new Response(body, { status: 200, headers: { "content-type": "image/png" } });

describe("frame routes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "updraft-frame-test-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("rejects anything outside the region × offset allow-list, never proxying it", async () => {
    let calls = 0;
    const { app } = makeApp(async () => {
      calls++;
      return ok();
    }, dir);
    for (const bad of [
      "/api/frames/n0q/15/m10m.png", // region out of range
      "/api/frames/n0q/x/m10m.png", // non-numeric region
      "/api/frames/n0q/3/m05m.png", // offset not served (build-lag guard)
      "/api/frames/n0q/3/m60m.png", // offset out of range
      "/api/frames/n0q/3/m10m", // missing .png
      "/api/frames/n0q/3/m10m.png/extra",
    ]) {
      const res = await app.request(bad);
      expect([400, 404]).toContain(res.status);
    }
    expect(calls).toBe(0);
  });

  it("fetches upstream once per bucket, then serves mem with bucket-aligned max-age", async () => {
    let nowMs = T0;
    let calls = 0;
    const { app } = makeApp(
      async () => {
        calls++;
        return ok();
      },
      dir,
      () => nowMs,
    );
    const a = await app.request("/api/frames/n0q/3/m10m.png");
    expect(a.status).toBe(200);
    expect(a.headers.get("content-type")).toBe("image/png");
    expect(a.headers.get("x-updraft-cache")).toBe("origin");
    // 5 s into the bucket → max-age = 295 s (revalidate exactly at the roll).
    expect(a.headers.get("cache-control")).toBe("public, max-age=295");
    const b = await app.request("/api/frames/n0q/3/m10m.png");
    expect(b.status).toBe(200);
    expect(b.headers.get("x-updraft-cache")).toBe("mem");
    // v14 Wave 8: weak ETag — a conditional revalidation of the same cached
    // bucket costs a 304 (no body), and a bucket roll yields a NEW tag.
    const etag = b.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    const cond = await app.request("/api/frames/n0q/3/m10m.png", { headers: { "if-none-match": etag! } });
    expect(cond.status).toBe(304);
    expect(cond.headers.get("etag")).toBe(etag);
    expect(calls).toBe(1); // still a single upstream render
    expect(calls).toBe(1);

    // The bucket rolls → exactly one new upstream render.
    nowMs += FRAME_TTL_MS;
    const c = await app.request("/api/frames/n0q/3/m10m.png");
    expect(c.headers.get("x-updraft-cache")).toBe("origin");
    expect(calls).toBe(2);
    // …and within the new bucket it is cached again.
    const d = await app.request("/api/frames/n0q/3/m10m.png");
    expect(d.headers.get("x-updraft-cache")).toBe("mem");
    expect(calls).toBe(2);
  });

  it("serves the previous bucket marked stale when the upstream render fails", async () => {
    let nowMs = T0;
    let fail = false;
    const { app } = makeApp(
      async () => (fail ? new Response("wms broken", { status: 500 }) : ok(PNG_A)),
      dir,
      () => nowMs,
    );
    const warm = await app.request("/api/frames/n0q/7/m25m.png");
    expect(warm.status).toBe(200);

    nowMs += FRAME_TTL_MS; // new bucket, upstream now down
    fail = true;
    const res = await app.request("/api/frames/n0q/7/m25m.png");
    expect(res.status).toBe(200); // complete old frame beats a hole
    expect(res.headers.get("x-updraft-cache")).toBe("stale");
    expect(res.headers.get("x-updraft-stale")).toBe("1");
    expect(res.headers.get("cache-control")).toBe("public, max-age=20");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG_A);
  });

  it("never serves a frame older than the stale lookback — 502 with nothing usable", async () => {
    let nowMs = T0;
    let fail = false;
    const { app } = makeApp(
      async () => (fail ? new Response("wms broken", { status: 500 }) : ok(PNG_A)),
      dir,
      () => nowMs,
    );
    expect((await app.request("/api/frames/n0q/9/m40m.png")).status).toBe(200);
    nowMs += 3 * FRAME_TTL_MS; // cached frame is now 3 buckets old
    fail = true;
    const res = await app.request("/api/frames/n0q/9/m40m.png");
    expect(res.status).toBe(502);
  });

  it("502s when the upstream fails with nothing cached (and retries once)", async () => {
    let calls = 0;
    const { app } = makeApp(async () => {
      calls++;
      return new Response("wms broken", { status: 500 });
    }, dir);
    const res = await app.request("/api/frames/n0q/1/m55m.png");
    expect(res.status).toBe(502);
    expect(calls).toBe(2); // FRAME_UPSTREAM_ATTEMPTS
  });

  it("dedups parallel in-flight requests for the same frame", async () => {
    let calls = 0;
    const { app } = makeApp(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 30));
      return ok();
    }, dir);
    const [a, b] = await Promise.all([
      app.request("/api/frames/n0q/5/m15m.png"),
      app.request("/api/frames/n0q/5/m15m.png"),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("persists frames on disk and serves them after a mem-less restart", async () => {
    const restartDir = fs.mkdtempSync(path.join(os.tmpdir(), "updraft-frame-restart-"));
    try {
      let nowMs = T0;
      let calls = 0;
      const fetchImpl = async () => {
        calls++;
        return ok(PNG_B);
      };
      const first = makeApp(fetchImpl, restartDir, () => nowMs);
      expect((await first.app.request("/api/frames/n0q/12/m30m.png")).status).toBe(200);
      expect(calls).toBe(1);

      // Same bucket, brand-new proxy (empty mem), same disk dir.
      const second = makeApp(fetchImpl, restartDir, () => nowMs);
      const res = await second.app.request("/api/frames/n0q/12/m30m.png");
      expect(res.status).toBe(200);
      expect(res.headers.get("x-updraft-cache")).toBe("disk");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG_B);
      expect(calls).toBe(1); // no new upstream fetch
    } finally {
      fs.rmSync(restartDir, { recursive: true, force: true });
    }
  });
});

describe("frame cache helpers", () => {
  it("frameKey identifies region × offset × bucket", () => {
    expect(frameKey(3, "m10m", 42)).toBe("3|m10m|42");
    expect(frameKey(3, "m10m", 43)).not.toBe(frameKey(3, "m10m", 42));
  });

  it("frameFreshMaxAgeSec counts down to the bucket roll", () => {
    const bucket = frameCacheBucket(T0);
    expect(frameFreshMaxAgeSec(bucket * FRAME_TTL_MS)).toBe(300);
    expect(frameFreshMaxAgeSec(bucket * FRAME_TTL_MS + 100_000)).toBe(200);
    expect(frameFreshMaxAgeSec(bucket * FRAME_TTL_MS + FRAME_TTL_MS - 1)).toBe(1);
  });
});

describe("frame warmer", () => {
  it("plans exactly the 150 frames the client can request", () => {
    const plan = frameWarmPlan(Date.now());
    expect(plan.length).toBe(FRAME_REGIONS.length * FRAME_OFFSETS.length); // 15 × 10
    const seen = new Set(plan.map((p) => `${p.region.id}|${p.offset}`));
    expect(seen.size).toBe(plan.length); // no duplicates
    // Newest safe offset first so the "current" frame warms before the tail.
    expect(plan[0].offset).toBe("m10m");
  });

  it("a pass warms every planned frame through the proxy", async () => {
    let calls = 0;
    const proxy = createFrameProxy({
      fetchImpl: (async () => {
        calls++;
        return ok();
      }) as typeof fetch,
      dir: null,
    });
    const warmer = startFrameWarmer(proxy, { intervalMs: 60_000, concurrency: 8 });
    const deadline = Date.now() + 10_000;
    while (calls < 150 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    warmer.stop();
    expect(calls).toBe(150);
    // Everything now serves from mem without a single new upstream call.
    const before = calls;
    for (const item of frameWarmPlan(Date.now()).slice(0, 10)) {
      const hit = await proxy.get(item.region, item.offset);
      expect(hit?.via).toBe("mem");
    }
    expect(calls).toBe(before);
  }, 15_000);
});

describe("hi-DPI frame route (v14 Wave 7)", () => {
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "updraft-frame-hi-test-"));
  afterAll(() => fs.rmSync(dir2, { recursive: true, force: true }));

  it("serves /hi/ frames at 2048 px in a cache namespace separate from std", async () => {
    let nowMs = T0;
    const seen: string[] = [];
    const { app } = makeApp(
      async (url: unknown) => {
        seen.push(String(url));
        return ok(PNG_B);
      },
      dir2,
      () => nowMs,
    );
    const hi = await app.request("/api/frames/n0q/hi/3/m10m.png");
    expect(hi.status).toBe(200);
    expect(seen[0]).toContain("WIDTH=2048&HEIGHT=2048");
    // mem hit: no refetch within the bucket
    await app.request("/api/frames/n0q/hi/3/m10m.png");
    expect(seen.length).toBe(1);
    // std frame for the same region/offset is a DIFFERENT cache entry (1024 px)
    const std = await app.request("/api/frames/n0q/3/m10m.png");
    expect(std.status).toBe(200);
    expect(seen.length).toBe(2);
    expect(seen[1]).toContain("WIDTH=1024&HEIGHT=1024");
  });

  it("rejects hi paths outside the allow-list", async () => {
    const { app } = makeApp(async () => ok(), dir2);
    for (const bad of [
      "/api/frames/n0q/hi/15/m10m.png",
      "/api/frames/n0q/hi/3/m05m.png",
      "/api/frames/n0q/hi/x/m10m.png",
    ]) {
      const res = await app.request(bad);
      expect([400, 404]).toContain(res.status);
    }
  });
});
