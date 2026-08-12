// Engine pool tests: inline fallback (no built worker in the test env),
// concurrency capping, register→render round-trip, missing-volume
// signaling, error propagation, close semantics.

import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { createEnginePool, defaultEnginePoolSize } from "./decode-pool";
import type { RegisterVolumeRequest, RenderTileTask } from "./decode-pool";

const FIXTURE = "/tmp/l2/Level2_KOHX_20260804_1659.ar2v";
function loadFixture(): Uint8Array | null {
  try {
    return new Uint8Array(fs.readFileSync(FIXTURE));
  } catch {
    return null;
  }
}

const KOHX = { lon: -86.5625, lat: 36.2472 };

function registerReq(bytes: Uint8Array, moments?: RegisterVolumeRequest["moments"]): RegisterVolumeRequest {
  return {
    site: "KOHX",
    stamp: "20260804_1659",
    ...KOHX,
    motion: null,
    bytes,
    moments,
  };
}

function renderReq(over: Partial<RenderTileTask> = {}): RenderTileTask {
  return { site: "KOHX", stamp: "20260804_1659", product: "ref", tilt: 1, z: 7, x: 33, y: 50, ...over };
}

describe("defaultEnginePoolSize (v14 Wave 8)", () => {
  it("derives from available parallelism, clamped to [2, 4], reserving a core", () => {
    expect(defaultEnginePoolSize(2)).toBe(2); // floor
    expect(defaultEnginePoolSize(3)).toBe(2);
    expect(defaultEnginePoolSize(4)).toBe(3);
    expect(defaultEnginePoolSize(8)).toBe(4); // cap
    expect(defaultEnginePoolSize(64)).toBe(4);
    expect(defaultEnginePoolSize(1)).toBe(2); // degenerate hosts still parallelize
    expect(defaultEnginePoolSize(Number.NaN)).toBe(2); // defensive
  });
});

describe("createEnginePool (inline mode)", () => {
  it("falls back to inline mode when the worker bundle is absent", () => {
    const pool = createEnginePool({ workerFile: "/nonexistent/worker.mjs" });
    expect(pool.mode).toBe("inline");
    void pool.close();
  });

  it("caps concurrency at the pool size and drains the queue", async () => {
    let running = 0;
    let peak = 0;
    const impl = {
      register: async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 15));
        running--;
        return { site: "TEST", volumeTime: 0, vcp: 0, radialCount: 0, cuts: [] };
      },
      render: () => ({ kind: "ok" as const, png: null }),
    };
    const pool = createEnginePool({ size: 2, impl });
    // v14 Wave 8: lanes pin by SITE — distinct sites spread across both
    // lanes; one site's many volumes all share a lane (the loop-thrash fix).
    const jobs = Array.from({ length: 6 }, (_, i) =>
      pool.register({ site: `TS${i}X`, stamp: `s${i}`, lon: 0, lat: 0, motion: null, bytes: new Uint8Array(4) }),
    );
    const out = await Promise.all(jobs);
    expect(out.length).toBe(6);
    expect(peak).toBeLessThanOrEqual(2);
    expect(peak).toBe(2); // the queue actually parallelized
    await pool.close();
  });

  it("pins the same (site|stamp) register+render to one lane", async () => {
    const seen: string[] = [];
    const impl = {
      register: (req: RegisterVolumeRequest) => {
        seen.push(`register:${req.stamp}`);
        return { site: req.site, volumeTime: 0, vcp: 0, radialCount: 0, cuts: [] };
      },
      render: (req: RenderTileTask) => {
        seen.push(`render:${req.stamp}`);
        return { kind: "ok" as const, png: Buffer.from("x") };
      },
    };
    const pool = createEnginePool({ size: 2, impl });
    await pool.register({ site: "KOHX", stamp: "s1", lon: 0, lat: 0, motion: null, bytes: new Uint8Array(2) });
    const out = await pool.render({ site: "KOHX", stamp: "s1", product: "ref", tilt: 1, z: 3, x: 0, y: 0 });
    expect(out).toEqual({ kind: "ok", png: Buffer.from("x") });
    expect(seen).toEqual(["register:s1", "render:s1"]);
    await pool.close();
  });

  it("propagates register errors and rejects after close", async () => {
    const pool = createEnginePool({
      size: 1,
      impl: {
        register: async () => {
          throw new Error("not an AR2V Level-2 volume (bad magic)");
        },
        render: () => ({ kind: "missing" as const }),
      },
    });
    await expect(
      pool.register({ site: "KOHX", stamp: "s1", lon: 0, lat: 0, motion: null, bytes: new Uint8Array(4) }),
    ).rejects.toThrow("bad magic");
    await pool.close();
    await expect(
      pool.register({ site: "KOHX", stamp: "s1", lon: 0, lat: 0, motion: null, bytes: new Uint8Array(4) }),
    ).rejects.toThrow("closed");
  });

  it("answers missing for a volume the store never registered", async () => {
    const pool = createEnginePool({ workerFile: "/nonexistent/worker.mjs" });
    const out = await pool.render(renderReq({ stamp: "19990101_0000" }));
    expect(out.kind).toBe("missing");
    await pool.close();
  });

  it("runs a HIGH-priority register ahead of queued normal registers", async () => {
    // v14 Wave 4: an interactive latest-volume load must jump the loop-
    // prefetch queue on a shared lane (cold sites FIFO-queued behind another
    // site's prefetch → "minutes to load").
    const seen: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const impl = {
      register: async (req: RegisterVolumeRequest) => {
        seen.push(req.stamp);
        if (req.stamp === "occupy") await gate; // hold the single lane
        return { site: req.site, volumeTime: 0, vcp: 0, radialCount: 0, cuts: [] };
      },
      render: () => ({ kind: "ok" as const, png: null }),
    };
    const pool = createEnginePool({ size: 1, impl });
    const occupy = pool.register({ site: "KOHX", stamp: "occupy", lon: 0, lat: 0, motion: null, bytes: new Uint8Array(2) });
    // Queue a normal (prefetch) register, then a high-priority one behind it.
    const normal = pool.register({ site: "KOHX", stamp: "normal-1", lon: 0, lat: 0, motion: null, bytes: new Uint8Array(2) });
    const high = pool.register({ site: "KTLX", stamp: "high-1", lon: 0, lat: 0, motion: null, bytes: new Uint8Array(2), priority: "high" });
    release();
    await Promise.all([occupy, normal, high]);
    expect(seen).toEqual(["occupy", "high-1", "normal-1"]);
    await pool.close();
  });
});

describe.skipIf(loadFixture() === null)("createEnginePool with the KOHX fixture", () => {
  const fixture = loadFixture()!;

  it("registers a real volume and renders tiles off the metadata path", async () => {
    const pool = createEnginePool({ size: 2, workerFile: "/nonexistent/worker.mjs" });
    const meta = await pool.register(registerReq(fixture, ["REF"]));
    expect(meta.site).toBe("KOHX");
    expect(meta.cuts.length).toBe(12);
    // Moment filter honored: REF present, VEL dropped from the decode.
    expect(meta.cuts[0].moments).toContain("REF");
    expect(meta.cuts[1].moments).not.toContain("VEL");
    const tile = await pool.render(renderReq());
    expect(tile.kind).toBe("ok");
    if (tile.kind === "ok") {
      expect(tile.png).not.toBeNull();
      expect(tile.png!.subarray(0, 4).toString()).toBe("RIFF");
      expect(tile.png!.subarray(8, 12).toString()).toBe("WEBP");
    }
    // Tilt the volume does not carry → ok:null (route turns it into a 404).
    const bad = await pool.render(renderReq({ tilt: 19 }));
    expect(bad).toEqual({ kind: "ok", png: null });
    await pool.close();
  }, 60_000);

  it("evicts by LRU at the volume cap and reports missing", async () => {
    const pool = createEnginePool({ size: 1, workerFile: "/nonexistent/worker.mjs", volumeCap: 2 });
    // Three distinct stamps with the same bytes — the cap-2 store must drop
    // the first registration.
    await pool.register(registerReq(fixture.slice(), ["REF"]));
    await pool.register({ ...registerReq(fixture.slice(), ["REF"]), stamp: "20260804_1654" });
    await pool.register({ ...registerReq(fixture.slice(), ["REF"]), stamp: "20260804_1649" });
    const evicted = await pool.render(renderReq());
    expect(evicted.kind).toBe("missing");
    const alive = await pool.render(renderReq({ stamp: "20260804_1649" }));
    expect(alive.kind).toBe("ok");
    await pool.close();
  }, 120_000);
});
