// Route + volume-manager tests: path validation, TDS catalog parsing,
// 202/Retry-After cold-site semantics, error → 502, and (fixture-backed,
// CI-skippable) a full mocked-TDS happy path: status → ready, tile → 200
// immutable PNG, second tile from cache, tilt/product rejection.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { describe, expect, it } from "vitest";
import { createL2Manager, parseL2TileRequest, registerL2Routes } from "./routes";
import { createEnginePool } from "./decode-pool";
import { createVolumeStore } from "./volume-store";
import { catalogUrl, fileUrl, parseLatestFile, utcYmd } from "./tds";

const FIXTURE = "/tmp/l2/Level2_KOHX_20260804_1659.ar2v";
function loadFixture(): Uint8Array | null {
  try {
    return new Uint8Array(fs.readFileSync(FIXTURE));
  } catch {
    return null;
  }
}

const CANNED_XML = `<?xml version="1.0"?>
<catalog xmlns="http://www.unidata.ucar.edu/namespaces/thredds/InvCatalog/v1.0">
  <dataset name="KOHX/20260804/" collectionType="TimeSeries">
    <dataset name="Level2_KOHX_20260804_1654.ar2v" urlPath="nexrad/level2/IDD/KOHX/20260804/Level2_KOHX_20260804_1654.ar2v" />
    <dataset name="Level2_KOHX_20260804_1659.ar2v" urlPath="nexrad/level2/IDD/KOHX/20260804/Level2_KOHX_20260804_1659.ar2v" />
    <dataset name="Level2_KOHX_20260804_1649.ar2v" urlPath="nexrad/level2/IDD/KOHX/20260804/Level2_KOHX_20260804_1649.ar2v" />
  </dataset>
</catalog>`;

// ------------------------------------------------------------ path parsing

describe("parseL2TileRequest", () => {
  it("accepts a valid ref tile path", () => {
    expect(
      parseL2TileRequest({ site: "kohx", product: "ref", tilt: "1", z: "7", x: "33", y: "50.png" }),
    ).toEqual({ site: "KOHX", product: "ref", tilt: 1, z: 7, x: 33, y: 50, vol: undefined });
  });

  it("rejects unknown sites and bad site shapes", () => {
    expect(parseL2TileRequest({ site: "XXXX", product: "ref", tilt: "1", z: "7", x: "1", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "KO", product: "ref", tilt: "1", z: "7", x: "1", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "K0HX", product: "ref", tilt: "1", z: "7", x: "1", y: "1.png" })).toBeNull();
  });

  it("accepts every registry product and rejects unknown ones", () => {
    for (const p of ["ref", "vel", "srv", "sw", "zdr", "cc", "kdp", "phi"]) {
      expect(
        parseL2TileRequest({ site: "KOHX", product: p, tilt: "1", z: "7", x: "1", y: "1.png" }),
        p,
      ).not.toBeNull();
    }
    expect(parseL2TileRequest({ site: "KOHX", product: "REF2", tilt: "1", z: "7", x: "1", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "KOHX", product: "n0q", tilt: "1", z: "7", x: "1", y: "1.png" })).toBeNull();
  });

  it("accepts a vol pin and rejects malformed vol stamps", () => {
    expect(
      parseL2TileRequest(
        { site: "KOHX", product: "ref", tilt: "1", z: "7", x: "1", y: "1.png" },
        { vol: "20260804_1659" },
      )?.vol,
    ).toBe("20260804_1659");
    expect(
      parseL2TileRequest(
        { site: "KOHX", product: "ref", tilt: "1", z: "7", x: "1", y: "1.png" },
        { vol: "2026-08-04" },
      ),
    ).toBeNull();
    expect(
      parseL2TileRequest(
        { site: "KOHX", product: "ref", tilt: "1", z: "7", x: "1", y: "1.png" },
        { vol: "../../etc" },
      ),
    ).toBeNull();
  });

  it("rejects out-of-range zoom/tilt and out-of-grid x/y", () => {
    expect(parseL2TileRequest({ site: "KOHX", product: "ref", tilt: "0", z: "7", x: "1", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "KOHX", product: "ref", tilt: "1", z: "2", x: "1", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "KOHX", product: "ref", tilt: "1", z: "11", x: "1", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "KOHX", product: "ref", tilt: "1", z: "7", x: "128", y: "1.png" })).toBeNull();
    expect(parseL2TileRequest({ site: "KOHX", product: "ref", tilt: "1", z: "7", x: "1", y: "-1.png" })).toBeNull();
  });
});

// ------------------------------------------------------------ TDS helpers

describe("tds helpers", () => {
  it("builds catalog and file URLs", () => {
    expect(catalogUrl("KOHX", "20260804")).toBe(
      "https://thredds.ucar.edu/thredds/catalog/nexrad/level2/IDD/KOHX/20260804/catalog.xml",
    );
    expect(fileUrl("nexrad/level2/IDD/KOHX/20260804/Level2_KOHX_20260804_1659.ar2v")).toBe(
      "https://thredds.ucar.edu/thredds/fileServer/nexrad/level2/IDD/KOHX/20260804/Level2_KOHX_20260804_1659.ar2v",
    );
    expect(utcYmd(new Date(Date.UTC(2026, 7, 4, 16, 59)))).toBe("20260804");
  });

  it("picks the newest volume from a catalog", () => {
    const latest = parseLatestFile(CANNED_XML, "KOHX")!;
    expect(latest.filename).toBe("Level2_KOHX_20260804_1659.ar2v");
    expect(latest.stamp).toBe("20260804_1659");
  });

  it("ignores other sites and empty catalogs", () => {
    expect(parseLatestFile(CANNED_XML, "KBMX")).toBeNull();
    expect(parseLatestFile("<catalog/>", "KOHX")).toBeNull();
  });
});

// ---------------------------------------------------------- manager states

describe("l2 manager cold/error semantics", () => {
  it("answers 202 + Retry-After while a cold volume downloads", async () => {
    // fetchImpl never resolves → the site stays in 'downloading'.
    const neverFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const manager = createL2Manager({ fetchImpl: neverFetch, autoPoll: false, tileCacheDir: null });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png");
    expect(res.status).toBe(202);
    expect(res.headers.get("retry-after")).toBe("5");
    const status = await app.request("/api/l2/KOHX/status");
    expect(status.status).toBe(200);
    const body = (await status.json()) as { state: string; downloading: boolean };
    expect(body.state).toBe("downloading");
    expect(body.downloading).toBe(true);
    manager.stop();
  });

  it("answers 502 when the site errored (catalog 404 → nothing to serve)", async () => {
    const failFetch = (() =>
      Promise.resolve(new Response("nope", { status: 404 }))) as unknown as typeof fetch;
    const manager = createL2Manager({ fetchImpl: failFetch, autoPoll: false, tileCacheDir: null });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    // Wait for the background load to fail.
    for (let i = 0; i < 50 && manager.status("KOHX").state !== "error"; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(manager.status("KOHX").state).toBe("error");
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png");
    expect(res.status).toBe(502);
    manager.stop();
  });

  it("rejects unknown sites and bad paths at the route", async () => {
    const neverFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const manager = createL2Manager({ fetchImpl: neverFetch, autoPoll: false, tileCacheDir: null });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    expect((await app.request("/api/l2/XXXX/status")).status).toBe(404);
    expect((await app.request("/api/l2/KOHX/n0q/1/7/33/50.png")).status).toBe(404);
    expect((await app.request("/api/l2/KOHX/ref/1/2/0/0.png")).status).toBe(404);
    expect((await app.request("/api/l2/KOHX/ref/1/7/33/50.png?vol=bad-stamp")).status).toBe(404);
    manager.stop();
  });
});

// ------------------------------------------------- fixture-backed happy path

describe.skipIf(loadFixture() === null)("l2 routes with mocked TDS (KOHX fixture)", () => {
  const fixture = loadFixture()!;
  const mockFetch = ((input: unknown) => {
    const url = String(input);
    if (url.includes("/catalog/")) {
      return Promise.resolve(new Response(CANNED_XML, { status: 200 }));
    }
    if (url.includes("/fileServer/")) {
      return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
    }
    return Promise.resolve(new Response("not found", { status: 404 }));
  }) as unknown as typeof fetch;

  // No storm-motion sounding in tests — SRV honesty path (motion: null).
  const noSounding = () => Promise.resolve(null);

  async function readyApp(managerOpts: Record<string, unknown> = {}) {
    const manager = createL2Manager({
      fetchImpl: mockFetch,
      autoPoll: false,
      autoPrefetch: false,
      tileCacheDir: null,
      soundingFn: noSounding,
      // Progressive first paint (v14 Wave 4): upgrade immediately in tests so
      // the FULL product map lands inside the poll budget below.
      firstPaintUpgradeMs: 0,
      ...managerOpts,
    });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    // Ready = state flip (phase 1, REF+VEL) AND the background all-moments
    // upgrade (kdp needs PHI — only present after the full decode lands).
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const s = manager.status("KOHX");
      if (s.state === "ready" && s.products?.kdp != null) break;
    }
    return { app, manager };
  }

  it("status flips to ready with volume metadata", async () => {
    const { app, manager } = await readyApp();
    expect(manager.status("KOHX").state).toBe("ready");
    const res = await app.request("/api/l2/KOHX/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      state: string;
      volume: string;
      time: string;
      cuts: Array<{ cut: number; elevation: number; gateSpacing: number; radialCount: number }>;
      products: Record<string, number[]>;
      srv: { motion: null };
      downloading: boolean;
    };
    expect(body.state).toBe("ready");
    expect(body.volume).toBe("Level2_KOHX_20260804_1659.ar2v");
    expect(body.time.startsWith("2026-08-04T16:5")).toBe(true);
    expect(body.downloading).toBe(false);
    manager.stop();

    // Cut metadata (tilt selector): 12 cuts with real elevation angles,
    // super-res 250 m gate spacing on the low cuts, split cuts first.
    expect(body.cuts.length).toBe(12);
    expect(body.cuts[0].elevation).toBeCloseTo(0.53, 1);
    expect(body.cuts[0].gateSpacing).toBe(250);
    const elevations = body.cuts.map((c) => c.elevation);
    expect(elevations).toContain(1.8);
    expect(Math.max(...elevations)).toBeGreaterThan(6);
    // Product availability map: vel needs the Doppler cuts, kdp needs PHI.
    expect(body.products.ref?.length).toBe(12);
    // VEL rides the Doppler/batch cuts (2,4,6,7…12); KDP the PHI cuts.
    expect(body.products.vel?.length).toBe(9);
    expect(body.products.kdp?.length).toBe(9);
    expect(body.srv.motion).toBeNull(); // stubbed sounding → honest null
  }, 30_000);

  it("serves an immutable PNG tile, then a cached second hit", async () => {
    const { app, manager } = await readyApp();
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("x-updraft-l2-volume")).toBe("20260804_1659");
    const tile = Buffer.from(await res.arrayBuffer());
    expect(tile.subarray(0, 4).toString()).toBe("RIFF");
    expect(tile.subarray(8, 12).toString()).toBe("WEBP");
    expect(tile.length).toBeGreaterThan(1000); // storm tile, not empty
    const res2 = await app.request("/api/l2/KOHX/ref/1/7/33/50.png");
    expect(res2.status).toBe(200);
    manager.stop();
  }, 30_000);

  it("404s a tilt the volume does not carry", async () => {
    const { app, manager } = await readyApp();
    const res = await app.request("/api/l2/KOHX/ref/19/7/33/50.png");
    expect(res.status).toBe(404);
    manager.stop();
  }, 30_000);

  it("serves a velocity tile and an RF-colored palette entry", async () => {
    const { app, manager } = await readyApp();
    const res = await app.request("/api/l2/KOHX/vel/2/7/33/50.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    manager.stop();
  }, 30_000);

  it("404s a product the cut does not carry (kdp needs PHI)", async () => {
    const { app, manager } = await readyApp();
    // Cut 2 (0.5° Doppler split cut) carries VEL/SW but no PHI.
    const res = await app.request("/api/l2/KOHX/kdp/2/7/33/50.png");
    expect(res.status).toBe(404);
    manager.stop();
  }, 30_000);

  it("prewarms the served tile onto every other ready loop frame", async () => {
    // Counting engine impl around the real volume store: prewarm renders
    // must show up as render() calls for the OTHER frames' stamps.
    const store = createVolumeStore();
    const rendered: string[] = [];
    const pool = createEnginePool({
      impl: {
        register: (req) => store.register(req),
        render: (req) => {
          rendered.push(`${req.stamp}|${req.product}|${req.tilt}|${req.z}/${req.x}/${req.y}`);
          return store.render(req);
        },
      },
    });
    const manager = createL2Manager({
      fetchImpl: mockFetch,
      autoPoll: false,
      tileCacheDir: null,
      soundingFn: noSounding,
      enginePool: pool,
    });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    // Wait for the latest volume AND the loop prefetch (3 frames ready).
    for (let i = 0; i < 600; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const f = manager.frames("KOHX", "ref").frames;
      if (manager.status("KOHX").state === "ready" && f.length === 3 && f.every((x) => x.ready)) break;
    }
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png");
    expect(res.status).toBe(200);
    // Give the bounded prewarm queue time to drain.
    for (let i = 0; i < 100 && rendered.length < 3; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const tileKey = (stamp: string) => `${stamp}|ref|1|7/33/50`;
    expect(rendered).toContain(tileKey("20260804_1659")); // the served render
    expect(rendered).toContain(tileKey("20260804_1654")); // prewarmed
    expect(rendered).toContain(tileKey("20260804_1649")); // prewarmed
    manager.stop();
  }, 120_000);
});

// ------------------------------------------------ cold-start disk seeding

describe.skipIf(loadFixture() === null)("l2 cold-start disk seeding (KOHX fixture)", () => {
  const fixture = loadFixture()!;

  it("serves tiles from the disk-cached volume with NO network", async () => {
    // Warm volume cache dir (as a previous run's volumePut would leave
    // behind); the network is a black hole (never resolves).
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "l2-seed-"));
    fs.mkdirSync(path.join(dir, "vol"), { recursive: true });
    fs.writeFileSync(path.join(dir, "vol", "KOHX_20260804_1659.ar2v"), fixture);
    const neverFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const noSounding = (() => Promise.resolve({ ok: false as const, reason: "test stub" })) as never;
    const manager = createL2Manager({
      fetchImpl: neverFetch,
      autoPoll: false,
      autoPrefetch: false,
      tileCacheDir: dir,
      soundingFn: noSounding,
    });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    // The seed decode (worker path, no network) flips the site ready even
    // though the catalog fetch never answers.
    for (let i = 0; i < 200 && manager.status("KOHX").state !== "ready"; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(manager.status("KOHX").state).toBe("ready");
    expect(manager.status("KOHX").time?.startsWith("2026-08-04T16:5")).toBe(true);
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png");
    expect(res.status).toBe(200);
    manager.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60_000);
});

// ------------------------------------------------ site loop (frames) tests

describe.skipIf(loadFixture() === null)("l2 site loop frames (KOHX fixture, mocked TDS)", () => {
  const fixture = loadFixture()!;
  const mockFetch = ((input: unknown) => {
    const url = String(input);
    if (url.includes("/catalog/")) return Promise.resolve(new Response(CANNED_XML, { status: 200 }));
    if (url.includes("/fileServer/")) return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
    return Promise.resolve(new Response("not found", { status: 404 }));
  }) as unknown as typeof fetch;
  const noSounding = (() => Promise.resolve({ ok: false as const, reason: "test stub" })) as never;

  async function loopApp() {
    const manager = createL2Manager({
      fetchImpl: mockFetch,
      autoPoll: false,
      tileCacheDir: null,
      soundingFn: noSounding,
    });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    // Wait for the latest volume AND the background loop prefetch.
    for (let i = 0; i < 600; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const f = manager.frames("KOHX", "ref").frames;
      if (manager.status("KOHX").state === "ready" && f.length === 3 && f.every((x) => x.ready)) break;
    }
    return { app, manager };
  }

  it("lists the catalog's volumes as frames, ascending, latest ready", async () => {
    const { app, manager } = await loopApp();
    const res = await app.request("/api/l2/KOHX/frames");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      cap: number;
      frames: Array<{ vol: string; time: string; ready: boolean }>;
    };
    expect(body.cap).toBe(12);
    expect(body.frames.map((f) => f.vol)).toEqual(["20260804_1649", "20260804_1654", "20260804_1659"]);
    expect(body.frames[2].time).toBe("2026-08-04T16:59:00.000Z");
    expect(body.frames.every((f) => f.ready)).toBe(true);
    manager.stop();
  }, 120_000);

  it("serves tiles pinned to an older loop volume via ?vol=", async () => {
    const { app, manager } = await loopApp();
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png?vol=20260804_1649");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("x-updraft-l2-volume")).toBe("20260804_1649");
    manager.stop();
  }, 120_000);

  it("202s a tile for a frame the catalog never carried", async () => {
    const { app, manager } = await loopApp();
    // Valid stamp shape, not in the catalog/prefetch set → downloading kick.
    const res = await app.request("/api/l2/KOHX/ref/1/7/33/50.png?vol=20260804_1200");
    expect(res.status).toBe(202);
    manager.stop();
  }, 120_000);

  it("frames readiness is per-product (kdp needs PHI+REF coverage)", async () => {
    const { app, manager } = await loopApp();
    // Prefetch decoded REF-only for the loop product 'ref'; kdp frames
    // report not-ready until a kdp tile forces the moment upgrade.
    const kdp = manager.frames("KOHX", "kdp").frames;
    expect(kdp.length).toBe(3);
    expect(kdp.some((f) => !f.ready)).toBe(true);
    const ref = manager.frames("KOHX", "ref").frames;
    expect(ref.every((f) => f.ready)).toBe(true);
    manager.stop();
  }, 120_000);

  it("prefetches archive volumes newest-first with concurrent downloads", async () => {
    const fixture = loadFixture()!;
    const requested: string[] = [];
    // Archive downloads hang until released — any overlap proves concurrency.
    const pending = new Map<string, (r: Response) => void>();
    const mockFetch = ((input: unknown) => {
      const url = String(input);
      if (url.includes("/catalog/")) return Promise.resolve(new Response(CANNED_XML, { status: 200 }));
      if (url.includes("/fileServer/")) {
        const stamp = /_(\d{8}_\d{4})\.ar2v$/.exec(url)?.[1] ?? "unknown";
        requested.push(stamp);
        if (stamp === "20260804_1659") {
          return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
        }
        return new Promise<Response>((resolve) => pending.set(stamp, resolve));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    }) as unknown as typeof fetch;
    const noSounding = (() => Promise.resolve({ ok: false as const, reason: "test stub" })) as never;
    const manager = createL2Manager({
      fetchImpl: mockFetch,
      autoPoll: false,
      tileCacheDir: null,
      soundingFn: noSounding,
    });
    manager.ensure("KOHX");
    // Wait for the latest volume AND both archive downloads in flight.
    for (let i = 0; i < 600 && !(manager.status("KOHX").state === "ready" && pending.size === 2); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    // Newest-first: the latest volume loads first, then the NEWEST archive
    // stamp (1654) before the older one (1649).
    expect(requested[0]).toBe("20260804_1659");
    expect(requested[1]).toBe("20260804_1654");
    expect(requested[2]).toBe("20260804_1649");
    // Concurrency proof: both archive downloads were issued while the first
    // was still unresolved (a sequential prefetch could never do this).
    expect(pending.size).toBe(2);
    // Release the downloads so the manager settles cleanly.
    for (const resolve of pending.values()) resolve(new Response(fixture.slice(), { status: 200 }));
    manager.stop();
  }, 120_000);

  it("paints progressively: ready on REF+VEL, full moments + loop after the upgrade", async () => {
    // v14 Wave 4: a cold site flips ready on the first-paint moments, the
    // all-moments decode lands in the background (ONE download — the
    // upgrade re-uses stashed bytes), THEN the loop prefetch kicks.
    const requested: string[] = [];
    const trackingFetch = ((input: unknown) => {
      const url = String(input);
      if (url.includes("/catalog/")) return Promise.resolve(new Response(CANNED_XML, { status: 200 }));
      if (url.includes("/fileServer/")) {
        const stamp = /_(\d{8}_\d{4})\.ar2v$/.exec(url)?.[1] ?? "unknown";
        requested.push(stamp);
        return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    }) as unknown as typeof fetch;
    const manager = createL2Manager({
      fetchImpl: trackingFetch,
      autoPoll: false,
      tileCacheDir: null,
      soundingFn: noSounding,
      firstPaintUpgradeMs: 50, // upgrade almost immediately
    });
    manager.ensure("KOHX");
    for (let i = 0; i < 400 && manager.status("KOHX").state !== "ready"; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(manager.status("KOHX").state).toBe("ready");
    // Settle: full upgrade (kdp needs PHI) + loop prefetch of all 3 stamps.
    for (let i = 0; i < 600; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const s = manager.status("KOHX");
      const f = manager.frames("KOHX", "ref").frames;
      if (s.products?.kdp != null && f.length === 3 && f.every((x) => x.ready)) break;
    }
    expect(manager.status("KOHX").products?.kdp?.length).toBe(9);
    expect([...new Set(requested)].sort()).toEqual(["20260804_1649", "20260804_1654", "20260804_1659"]);
    // The latest volume was downloaded EXACTLY ONCE — the background
    // all-moments upgrade re-used the phase-1 byte stash (memory-only mode,
    // no disk volume cache in this test).
    expect(requested.filter((s) => s === "20260804_1659").length).toBe(1);
    manager.stop();
  }, 120_000);

  it("gates the loop prefetch until the all-moments upgrade lands", async () => {
    const requested: string[] = [];
    const trackingFetch = ((input: unknown) => {
      const url = String(input);
      if (url.includes("/catalog/")) return Promise.resolve(new Response(CANNED_XML, { status: 200 }));
      if (url.includes("/fileServer/")) {
        requested.push(/_(\d{8}_\d{4})\.ar2v$/.exec(url)?.[1] ?? "unknown");
        return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    }) as unknown as typeof fetch;
    const manager = createL2Manager({
      fetchImpl: trackingFetch,
      autoPoll: false,
      tileCacheDir: null,
      soundingFn: noSounding,
      firstPaintUpgradeMs: 60_000, // upgrade stays pending for the whole test
    });
    manager.ensure("KOHX");
    for (let i = 0; i < 400 && manager.status("KOHX").state !== "ready"; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(manager.status("KOHX").state).toBe("ready");
    // Phase-1 honesty: ref (and vel/srv) available; dual-pol products only
    // appear after the background upgrade.
    expect(manager.status("KOHX").products?.ref?.length).toBe(12);
    expect(manager.status("KOHX").products?.vel?.length).toBe(9);
    expect(manager.status("KOHX").products?.kdp).toBeUndefined();
    // Prefetch must NOT compete with the pending upgrade: only the latest
    // volume was fetched, zero archive requests.
    await new Promise((r) => setTimeout(r, 300));
    expect(requested).toEqual(["20260804_1659"]);
    manager.stop(); // clears the pending upgrade timer
  }, 60_000);

  it("keep-warm (v14 Wave 5): an evicted site still tracks the latest volume — bytes only, no decode", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "l2-keepwarm-"));
    // Catalog serves 1659 as newest until `bumped`, then 1704 appears.
    let bumped = false;
    const xmlFor = (site: string) => {
      const extra = bumped
        ? `    <dataset name="Level2_${site}_20260804_1704.ar2v" urlPath="nexrad/level2/IDD/${site}/20260804/Level2_${site}_20260804_1704.ar2v" />\n`
        : "";
      return (
        `<?xml version="1.0"?>\n<catalog xmlns="http://www.unidata.ucar.edu/namespaces/thredds/InvCatalog/v1.0">\n` +
        `  <dataset name="${site}/20260804/" collectionType="TimeSeries">\n` +
        `    <dataset name="Level2_${site}_20260804_1654.ar2v" urlPath="nexrad/level2/IDD/${site}/20260804/Level2_${site}_20260804_1654.ar2v" />\n` +
        `    <dataset name="Level2_${site}_20260804_1659.ar2v" urlPath="nexrad/level2/IDD/${site}/20260804/Level2_${site}_20260804_1659.ar2v" />\n` +
        extra +
        `  </dataset>\n</catalog>`
      );
    };
    const downloads: string[] = [];
    const kwFetch = ((input: unknown) => {
      const url = String(input);
      const site = /IDD\/([A-Z]{4})\//.exec(url)?.[1] ?? "KOHX";
      if (url.includes("/catalog/")) return Promise.resolve(new Response(xmlFor(site), { status: 200 }));
      if (url.includes("/fileServer/")) {
        downloads.push(`${site}:${/_(\d{8}_\d{4})\.ar2v$/.exec(url)?.[1] ?? "?"}`);
        return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    }) as unknown as typeof fetch;
    const manager = createL2Manager({
      fetchImpl: kwFetch,
      autoPoll: true,
      pollMs: 100,
      autoPrefetch: false,
      tileCacheDir: dir,
      soundingFn: noSounding,
      firstPaintUpgradeMs: 0,
      maxSites: 1,
    });
    // 1. KOHX becomes ready (volume bytes land on disk as 20260804_1659).
    manager.ensure("KOHX");
    for (let i = 0; i < 400 && manager.status("KOHX").state !== "ready"; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(manager.status("KOHX").state).toBe("ready");
    // 2. A newer scan appears on TDS; KOHX evicts behind KTLX.
    bumped = true;
    manager.ensure("KTLX");
    for (let i = 0; i < 400 && manager.status("KTLX").state !== "ready"; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    // maxSites: 1 → KOHX evicted from the decoded set…
    expect(manager.status("KOHX").state).toBe("downloading"); // no entry → synthetic state
    // 3. …but the keep-warm pass background-downloads 1704 BYTES for KOHX.
    const target = path.join(dir, "vol", "KOHX_20260804_1704.ar2v");
    for (let i = 0; i < 300 && !fs.existsSync(target); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(fs.existsSync(target)).toBe(true);
    expect(downloads).toContain("KOHX:20260804_1704");
    // Bytes only: no KOHX re-decode — it never re-enters the decoded set.
    expect(manager.status("KOHX").state).toBe("downloading");
    manager.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60_000);
});

// --------------------------------------- single-image loop frames (T2 disc)

describe.skipIf(loadFixture() === null)("l2 disc frames (KOHX fixture, mocked TDS)", () => {
  const fixture = loadFixture()!;
  const mockFetch = ((input: unknown) => {
    const url = String(input);
    if (url.includes("/catalog/")) return Promise.resolve(new Response(CANNED_XML, { status: 200 }));
    if (url.includes("/fileServer/")) return Promise.resolve(new Response(fixture.slice(), { status: 200 }));
    return Promise.resolve(new Response("not found", { status: 404 }));
  }) as unknown as typeof fetch;
  const noSounding = () => Promise.resolve(null);

  async function readyApp(managerOpts: Record<string, unknown> = {}) {
    const manager = createL2Manager({
      fetchImpl: mockFetch,
      autoPoll: false,
      autoPrefetch: false,
      tileCacheDir: null,
      soundingFn: noSounding,
      firstPaintUpgradeMs: 0,
      ...managerOpts,
    });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const s = manager.status("KOHX");
      if (s.state === "ready" && s.products?.kdp != null) break;
    }
    return { app, manager };
  }

  it("serves an immutable 2048² WebP disc frame, then a cached second hit", async () => {
    const { app, manager } = await readyApp();
    const res = await app.request("/api/l2/KOHX/ref/1/disc.webp");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("x-updraft-l2-volume")).toBe("20260804_1659");
    const img = Buffer.from(await res.arrayBuffer());
    expect(img.subarray(0, 4).toString()).toBe("RIFF");
    expect(img.subarray(8, 12).toString()).toBe("WEBP");
    expect(img.length).toBeGreaterThan(1000); // a real disc render, not empty
    // Second hit: same bytes straight from the cache.
    const res2 = await app.request("/api/l2/KOHX/ref/1/disc.webp");
    expect(res2.status).toBe(200);
    const img2 = Buffer.from(await res2.arrayBuffer());
    expect(img2.equals(img)).toBe(true);
    manager.stop();
  }, 60_000);

  it("renders ONCE per (volume, product, tilt) — the second hit never reaches the engine", async () => {
    const store = createVolumeStore();
    const discRenders: string[] = [];
    const pool = createEnginePool({
      impl: {
        register: (req) => store.register(req),
        render: (req) => {
          if (req.disc) discRenders.push(`${req.stamp}|${req.product}|${req.tilt}`);
          return store.render(req);
        },
      },
    });
    const { app, manager } = await readyApp({ enginePool: pool });
    const res = await app.request("/api/l2/KOHX/ref/1/disc.webp");
    expect(res.status).toBe(200);
    expect(discRenders).toEqual(["20260804_1659|ref|1"]);
    const res2 = await app.request("/api/l2/KOHX/ref/1/disc.webp");
    expect(res2.status).toBe(200);
    expect(discRenders).toEqual(["20260804_1659|ref|1"]); // cache hit, no re-render
    manager.stop();
  }, 60_000);

  it("serves a vol-pinned loop frame and a velocity disc", async () => {
    const { app, manager } = await readyApp();
    const res = await app.request("/api/l2/KOHX/ref/1/disc.webp?vol=20260804_1659");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-updraft-l2-volume")).toBe("20260804_1659");
    const vel = await app.request("/api/l2/KOHX/vel/2/disc.webp");
    expect(vel.status).toBe(200);
    expect(vel.headers.get("content-type")).toBe("image/webp");
    manager.stop();
  }, 60_000);

  it("404s a tilt the volume does not carry and a product the cut lacks", async () => {
    const { app, manager } = await readyApp();
    expect((await app.request("/api/l2/KOHX/ref/19/disc.webp")).status).toBe(404);
    // Cut 2 (Doppler split cut) carries VEL/SW but no PHI → kdp impossible.
    expect((await app.request("/api/l2/KOHX/kdp/2/disc.webp")).status).toBe(404);
    manager.stop();
  }, 60_000);

  it("404s invalid paths and 202s a cold site", async () => {
    const { app, manager } = await readyApp();
    expect((await app.request("/api/l2/XXXX/ref/1/disc.webp")).status).toBe(404);
    expect((await app.request("/api/l2/KOHX/n0q/1/disc.webp")).status).toBe(404);
    expect((await app.request("/api/l2/KOHX/ref/0/disc.webp")).status).toBe(404);
    expect((await app.request("/api/l2/KOHX/ref/1/disc.webp?vol=bad-stamp")).status).toBe(404);
    manager.stop();

    const neverFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const cold = createL2Manager({ fetchImpl: neverFetch, autoPoll: false, tileCacheDir: null });
    const coldApp = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(coldApp, cold);
    const res = await coldApp.request("/api/l2/KOHX/ref/1/disc.webp");
    expect(res.status).toBe(202);
    expect(res.headers.get("retry-after")).toBe("5");
    cold.stop();
  }, 60_000);

  it("prewarms the served disc onto every other ready loop frame", async () => {
    const store = createVolumeStore();
    const discPrewarms: string[] = [];
    const pool = createEnginePool({
      impl: {
        register: (req) => store.register(req),
        render: (req) => {
          if (req.disc) discPrewarms.push(req.stamp);
          return store.render(req);
        },
      },
    });
    const manager = createL2Manager({
      fetchImpl: mockFetch,
      autoPoll: false,
      tileCacheDir: null,
      soundingFn: noSounding,
      enginePool: pool,
    });
    const app = new Hono<{ Bindings: HttpBindings }>();
    registerL2Routes(app, manager);
    manager.ensure("KOHX");
    // Wait for the latest volume AND the loop prefetch (3 frames ready).
    for (let i = 0; i < 600; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const f = manager.frames("KOHX", "ref").frames;
      if (manager.status("KOHX").state === "ready" && f.length === 3 && f.every((x) => x.ready)) break;
    }
    const res = await app.request("/api/l2/KOHX/ref/1/disc.webp");
    expect(res.status).toBe(200);
    // Give the bounded prewarm queue time to drain.
    for (let i = 0; i < 200 && discPrewarms.length < 3; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(discPrewarms).toContain("20260804_1659"); // the served render
    expect(discPrewarms).toContain("20260804_1654"); // prewarmed loop frames
    expect(discPrewarms).toContain("20260804_1649");
    manager.stop();
  }, 120_000);
});
