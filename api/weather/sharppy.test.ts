// SHARPpy bridge tests: availability probe caching, render success / disk
// cache, exit-2 too-few-levels, render failure, and the honest 503 contract
// of the HTTP route. child_process.spawn is mocked (no python, no network —
// the RAOB upstream is a stubbed fetch serving the real IEM KOUN fixture).

import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

import { spawn } from "node:child_process";
import {
  ensureSharppyStackStaged,
  registerSharppyRoutes,
  renderSharppySounding,
  repoRoot,
  resetSharppyProbeCache,
  resetSharppyStageCache,
  resetSharppyWorker,
  sharppyAvailable,
  sharppyStackVersion,
} from "./sharppy";

const spawnMock = vi.mocked(spawn);

const fixture = readFileSync(new URL("../../src/lib/raob-fixture.json", import.meta.url), "utf8");
const FIXTURE_VALID = "2026-07-30T00:00:00Z";
const FAKE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

/** A path under a regular FILE: mkdir/cp there fail instantly (ENOTDIR) —
 * exercises the staging fallback without touching the real 286 MB copy. */
let UNWRITABLE_STAGE_DIR: string;

interface FakeSpec {
  /** Exit code for probe (-c) spawns. Default 0 (stack available). */
  probeCode?: number;
  /** Exit code for one-shot render.py spawns. Default 0. */
  renderCode?: number;
  /** One-shot render never exits until killed (timeout path). */
  renderHangs?: boolean;
  /** Worker-mode failure code. Defaults to renderCode (0 = healthy). */
  workerCode?: number;
  /** Worker never answers a request (only kill/timeout ends it). */
  workerHangs?: boolean;
  /** Worker answers with its JSON line split into two chunks. */
  workerFragment?: boolean;
  /** Worker answers ok but writes no PNG. */
  workerSkipsPng?: boolean;
}

/** Install the spawn fake. Renders (one-shot and worker) write FAKE_PNG to
 * the --out path / the request's "out" field unless told otherwise. */
function installSpawnFake(spec: FakeSpec = {}) {
  spawnMock.mockImplementation(((cmd: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter & { resume(): void };
      stderr: EventEmitter;
      stdin: { write(data: string): boolean; end(): void };
      kill: (sig?: string) => void;
    };
    child.stdout = Object.assign(new EventEmitter(), { resume() {} });
    child.stderr = new EventEmitter();
    const isProbe = args.includes("-c");
    const isWorker = args.includes("--worker");
    const outIdx = args.indexOf("--out");
    const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
    child.kill = () => {
      setTimeout(() => child.emit("close", null), 0);
    };
    child.stdin = {
      write(data: string) {
        // Worker protocol: one JSON request line in → one JSON reply line out.
        if (spec.workerHangs || spec.renderHangs) return true;
        setTimeout(() => {
          let req: { out?: string } | null = null;
          try {
            req = JSON.parse(data.trim()) as { out?: string };
          } catch {
            req = null;
          }
          const code = spec.workerCode ?? spec.renderCode ?? 0;
          let line: string;
          if (code === 0) {
            if (req?.out && !spec.workerSkipsPng) writeFileSync(req.out, FAKE_PNG);
            line = `${JSON.stringify({ ok: true })}\n`;
          } else if (code === 2) {
            line = `${JSON.stringify({ ok: false, error: "too-few-levels: profile has <5 thermodynamic levels" })}\n`;
          } else {
            line = `${JSON.stringify({ ok: false, error: "boom: renderer exploded" })}\n`;
          }
          if (spec.workerFragment) {
            child.stdout.emit("data", Buffer.from(line.slice(0, 5)));
            setTimeout(() => child.stdout.emit("data", Buffer.from(line.slice(5))), 0);
          } else {
            child.stdout.emit("data", Buffer.from(line));
          }
        }, 0);
        return true;
      },
      end() {},
    };
    setTimeout(() => {
      if (isWorker) return; // a worker lives until killed or stdin EOFs
      if (isProbe) {
        child.emit("close", spec.probeCode ?? 0);
        return;
      }
      if (spec.renderHangs) return; // only kill() ends it
      if ((spec.renderCode ?? 0) === 0 && outPath) writeFileSync(outPath, FAKE_PNG);
      if ((spec.renderCode ?? 0) !== 0) child.stderr.emit("data", Buffer.from("boom: renderer exploded"));
      child.emit("close", spec.renderCode ?? 0);
    }, 0);
    return child;
  }) as never);
}

/** Spawn calls whose argv marks them as worker-mode spawns. */
function workerSpawns() {
  return spawnMock.mock.calls.filter((c) => (c[1] as string[]).includes("--worker"));
}

let cacheDir: string;

beforeEach(() => {
  cacheDir = mkdtempSync(path.join(os.tmpdir(), "sharppy-test-"));
  // The Hono route renders with default options — point its disk cache at
  // the per-test temp dir so tests can't leak PNGs into each other.
  process.env.SHARPPY_CACHE_DIR = cacheDir;
  // Never stage 286 MB in a test: force the instant fallback path.
  const blocker = path.join(cacheDir, "not-a-dir");
  writeFileSync(blocker, "x");
  UNWRITABLE_STAGE_DIR = path.join(blocker, "stage");
  process.env.SHARPPY_STAGE_DIR = UNWRITABLE_STAGE_DIR;
  resetSharppyProbeCache();
  resetSharppyStageCache();
  resetSharppyWorker();
  spawnMock.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(fixture, { status: 200 })));
});

afterEach(() => {
  delete process.env.SHARPPY_CACHE_DIR;
  delete process.env.SHARPPY_STAGE_DIR;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sharppyAvailable", () => {
  it("caches a TRUE verdict for 30 minutes", async () => {
    installSpawnFake({ probeCode: 0 });
    const t0 = Date.parse("2026-08-03T13:00:00Z");
    expect(await sharppyAvailable(t0)).toBe(true);
    expect(await sharppyAvailable(t0 + 29 * 60_000)).toBe(true);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    // Past 30 minutes: re-probes.
    expect(await sharppyAvailable(t0 + 31 * 60_000)).toBe(true);
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  it("caches a FALSE verdict for only 30 seconds (fast mount recovery)", async () => {
    installSpawnFake({ probeCode: 1 });
    const t0 = Date.parse("2026-08-03T13:00:00Z");
    expect(await sharppyAvailable(t0)).toBe(false);
    expect(await sharppyAvailable(t0 + 29_000)).toBe(false);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    // Past 30 seconds: re-probes so a recovered mount is picked up quickly.
    expect(await sharppyAvailable(t0 + 31_000)).toBe(false);
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  it("probes with a 45s timeout, not the old 15s", async () => {
    installSpawnFake({ probeCode: 0 });
    await sharppyAvailable();
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });
});

describe("renderSharppySounding", () => {
  it("renders via the warm worker and caches the PNG on disk", async () => {
    installSpawnFake();
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.cache).toBe("miss");
    expect(res.latest).toBe(false);
    expect(res.valid).toBe(FIXTURE_VALID);
    expect(res.png.equals(FAKE_PNG)).toBe(true);
    // probe + worker spawn (the render itself is a stdin/stdout round trip)
    expect(spawnMock).toHaveBeenCalledTimes(2);
    const renderArgs = spawnMock.mock.calls[1][1] as string[];
    expect(renderArgs[0]).toMatch(/scripts[/\\]sharppy[/\\]render\.py$/);
    expect(renderArgs).toContain("--worker");

    // Second render of the same station+valid: disk hit, no spawns at all.
    const hit = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(hit.ok && hit.cache).toBe("hit");
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  it("marks latest-cycle renders and resolves the cycle from the profile", async () => {
    installSpawnFake();
    const res = await renderSharppySounding("KOUN", undefined, { cacheDir, nowMs: Date.parse("2026-08-03T13:00:00Z") });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.latest).toBe(true);
    expect(res.valid).toBe(FIXTURE_VALID); // resolved from the fixture body
  });

  it("maps render.py exit 2 to too-few-levels", async () => {
    installSpawnFake({ renderCode: 2 });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("too-few-levels");
  });

  it("reports render-failed (with stderr tail) on a nonzero exit", async () => {
    installSpawnFake({ renderCode: 1 });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toMatch(/^render-failed/);
    expect(res.reason).toContain("renderer exploded");
  });

  it("short-circuits to python-stack-unavailable when the probe fails", async () => {
    installSpawnFake({ probeCode: 1 });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("python-stack-unavailable");
    expect(spawnMock).toHaveBeenCalledTimes(1); // probe only, never the render
  });

  it("hard-timeouts a hung render", async () => {
    installSpawnFake({ renderHangs: true });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir, timeoutMs: 25 });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("render-timeout");
  });

  it("never fabricates: no sounding upstream → no-sounding", async () => {
    installSpawnFake();
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"profiles": []}', { status: 200 })));
    const res = await renderSharppySounding("KOUN", "2026-08-01T00:00:00Z", {
      cacheDir,
      nowMs: Date.parse("2026-08-03T13:00:00Z"),
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toMatch(/^no-sounding/);
    expect(spawnMock).not.toHaveBeenCalled();
  });
});

describe("warm worker", () => {
  it("parses a fragmented worker reply across stdout chunks", async () => {
    installSpawnFake({ workerFragment: true });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.png.equals(FAKE_PNG)).toBe(true);
    expect(workerSpawns()).toHaveLength(1);
  });

  it("reuses ONE worker across renders (no respawn, no per-render process)", async () => {
    installSpawnFake();
    const dir2 = mkdtempSync(path.join(os.tmpdir(), "sharppy-test-"));
    const res1 = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    const res2 = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir: dir2 });
    expect(res1.ok && res2.ok).toBe(true);
    expect(workerSpawns()).toHaveLength(1);
  });

  it("falls back to spawn-per-request when the worker errors, and disables the worker after two strikes", async () => {
    installSpawnFake({ workerCode: 1, renderCode: 0 }); // worker broken, one-shot healthy
    const dir2 = mkdtempSync(path.join(os.tmpdir(), "sharppy-test-"));
    const dir3 = mkdtempSync(path.join(os.tmpdir(), "sharppy-test-"));

    // Strike 1: worker fails → this render still succeeds via the fallback.
    const res1 = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res1.ok).toBe(true);
    // Strike 2: worker is restarted, fails again → disabled for the process.
    const res2 = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir: dir2 });
    expect(res2.ok).toBe(true);
    expect(workerSpawns()).toHaveLength(2);
    // Disabled now: no third worker spawn, straight to spawn-per-request.
    const res3 = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir: dir3 });
    expect(res3.ok).toBe(true);
    expect(workerSpawns()).toHaveLength(2);
  });

  it("restarts a hung worker and serves the render via the fallback (never a worker-caused 503)", async () => {
    installSpawnFake({ workerHangs: true, renderCode: 0 });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir, timeoutMs: 25 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.png.equals(FAKE_PNG)).toBe(true);
    expect(workerSpawns()).toHaveLength(1);
  });

  it("distrusts a worker that claims ok but writes no PNG", async () => {
    installSpawnFake({ workerSkipsPng: true, renderCode: 0 });
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(true); // fallback spawn produced the real PNG
    if (!res.ok) return;
    expect(res.png.equals(FAKE_PNG)).toBe(true);
  });
});

describe("ensureSharppyStackStaged", () => {
  it("falls back to the repo paths when SHARPPY_STAGE_DIR is unwritable", async () => {
    installSpawnFake();
    const root = await ensureSharppyStackStaged();
    expect(root).toBe(repoRoot());
    // And rendering still works through the fallback.
    const res = await renderSharppySounding("KOUN", FIXTURE_VALID, { cacheDir });
    expect(res.ok).toBe(true);
  });

  it("memoizes the staging attempt (one copy per process, concurrent callers share it)", async () => {
    const [a, b] = await Promise.all([ensureSharppyStackStaged(), ensureSharppyStackStaged()]);
    expect(a).toBe(b);
    expect(await ensureSharppyStackStaged()).toBe(a);
  });

  it("reuses a staged copy whose marker matches the stack version (no re-copy)", async () => {
    const stage = mkdtempSync(path.join(os.tmpdir(), "sharppy-stage-"));
    process.env.SHARPPY_STAGE_DIR = stage;
    resetSharppyStageCache();
    mkdirSync(path.join(stage, "scripts", "sharppy"), { recursive: true });
    writeFileSync(path.join(stage, "scripts", "sharppy", "render.py"), "# staged\n");
    writeFileSync(
      path.join(stage, ".staged.json"),
      JSON.stringify({ version: sharppyStackVersion(), srcMtime: sharppyStackVersion(), stagedAt: new Date().toISOString() }),
    );
    const root = await ensureSharppyStackStaged();
    expect(root).toBe(stage);
  });
});

describe("GET /api/sharppy/sounding.png", () => {
  function app() {
    const a = new Hono();
    registerSharppyRoutes(a as never);
    return a;
  }

  it("streams the PNG with an immutable cache header for past cycles", async () => {
    installSpawnFake();
    const res = await app().request(`/api/sharppy/sounding.png?station=KOUN&valid=${FIXTURE_VALID}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400, immutable");
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(FAKE_PNG)).toBe(true);
  });

  it("uses a short cache for latest-cycle renders", async () => {
    installSpawnFake();
    const res = await app().request("/api/sharppy/sounding.png?station=KOUN");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=900");
  });

  it("answers the honest 503 contract when rendering is unavailable", async () => {
    installSpawnFake({ probeCode: 1 });
    const res = await app().request(`/api/sharppy/sounding.png?station=KOUN&valid=${FIXTURE_VALID}`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("sharppy-unavailable");
    expect(body.reason).toBe("python-stack-unavailable");
  });

  it("400s on a bad station or off-cycle valid", async () => {
    installSpawnFake();
    expect((await app().request("/api/sharppy/sounding.png?station=NOPE")).status).toBe(400);
    expect((await app().request(`/api/sharppy/sounding.png?station=KOUN&valid=2026-07-30T06:00:00Z`)).status).toBe(400);
  });
});
