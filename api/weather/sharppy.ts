// SHARPpy server-side rendering bridge (observed RAOB soundings only).
//
// The authentic SHARPpy SPCWindow renderer is vendored under vendor/sharppy
// (+ vendor/pylibs) with the headless driver at scripts/sharppy/render.py
// (proven: renders the real KOUN fixture in ~5-8 s cold). This module feeds
// it a real observed profile from the IEM raob.py path (api/weather/raob.ts)
// and streams back the PNG. Honest degradation: when the python stack is
// missing, the render fails, or the profile is too thin, the caller gets
// { ok: false, reason } and the HTTP route answers 503
// { error: "sharppy-unavailable", reason } — we NEVER fabricate an image;
// the frontend falls back to its native renderer.
//
// Ops guardrails: concurrency cap 2 renders, 90 s hard timeout, on-disk PNG
// cache keyed station+valid (past cycles are immutable once ingested).
//
// FUSE-mount mitigations (the vendored stack is 286 MB and the mount
// degrades 10-20x at times): the stack is staged once per process onto
// local disk (ensureSharppyStackStaged), the probe tolerates slow imports
// (45 s) and caches TRUE verdicts for 30 min, and renders prefer ONE
// persistent warm python worker (imports paid once) with spawn-per-request
// as the permanent fallback if the worker cannot stay up.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import type { RaobProfile } from "../../contracts/raob";
import { RAOB_STATION_BY_ID } from "../../src/lib/raob-stations";
import { getLatestSounding, getSounding, normalizeValidTime } from "./raob";

const PYTHON = process.env.SHARPPY_PYTHON || "python3.11";
const PROBE_TIMEOUT_MS = 45_000; // FUSE-degraded imports are the norm
const PROBE_OK_TTL_MS = 30 * 60 * 1000; // a working stack stays trusted
const PROBE_FAIL_TTL_MS = 30 * 1000; // recover fast when the mount does
const STAGE_WAIT_MS = 20_000; // max a request waits for staging before using repo paths
const RENDER_TIMEOUT_MS = 90_000;
const MAX_CONCURRENT_RENDERS = 2;
const MIN_LEVELS = 5; // render.py exit 2 below this — guard server-side too

/** Repo root: works from the source tree (api/weather/), the esbuild bundle
 * (dist/boot.js), and any cwd that is the repo root. */
export function repoRoot(): string {
  const candidates = [
    process.cwd(),
    path.resolve(import.meta.dirname, "../.."),
    path.resolve(import.meta.dirname, ".."),
  ];
  for (const c of candidates) {
    if (existsSync(path.join(c, "scripts", "sharppy", "render.py"))) return c;
  }
  return process.cwd();
}

// ---------------------------------------------------------------- staging
// The vendored python stack lives on a FUSE mount that degrades 10-20x at
// times — importing 286 MB of numpy/PyQt5/sharppy through a sick mount blows
// the probe timeout and makes cold renders glacial. Stage it ONCE per
// process onto local disk and run probe/render/worker from there. ANY
// staging failure falls back to the repo paths — staging must never break
// rendering.

const STAGE_MARKER = ".staged.json";

let stagedRoot: string | null = null;
let stagePromise: Promise<string> | null = null;

export function sharppyStageDir(): string {
  return process.env.SHARPPY_STAGE_DIR || path.join(os.tmpdir(), "updraft-sharppy-stack");
}

/** Version token for the vendored stack — bumps whenever render.py changes. */
export function sharppyStackVersion(root: string = repoRoot()): string {
  try {
    return String(statSync(path.join(root, "scripts", "sharppy", "render.py")).mtimeMs);
  } catch {
    return "0";
  }
}

/** Test hook — forget the memoized staging verdict so a test can re-stage. */
export function resetSharppyStageCache(): void {
  stagedRoot = null;
  stagePromise = null;
}

async function stageStack(): Promise<string> {
  const root = repoRoot();
  const dest = sharppyStageDir();
  const version = sharppyStackVersion(root);
  try {
    // A valid marker from a previous process lets us skip the copy entirely.
    const markerRaw = await readFile(path.join(dest, STAGE_MARKER), "utf8").catch(() => null);
    if (markerRaw && existsSync(path.join(dest, "scripts", "sharppy", "render.py"))) {
      try {
        const marker = JSON.parse(markerRaw) as { version?: string };
        if (marker.version === version) {
          stagedRoot = dest;
          return dest;
        }
      } catch {
        // Corrupt marker → re-stage.
      }
    }
    await mkdir(path.join(dest, "vendor"), { recursive: true });
    await mkdir(path.join(dest, "scripts"), { recursive: true });
    // `cp -a` equivalents; force-overwrites a half-finished previous stage.
    // The marker is written LAST so a crashed copy is never mistaken valid.
    await cp(path.join(root, "vendor", "pylibs"), path.join(dest, "vendor", "pylibs"), { recursive: true, force: true });
    await cp(path.join(root, "vendor", "sharppy"), path.join(dest, "vendor", "sharppy"), { recursive: true, force: true });
    await cp(path.join(root, "scripts", "sharppy"), path.join(dest, "scripts", "sharppy"), { recursive: true, force: true });
    await writeFile(
      path.join(dest, STAGE_MARKER),
      JSON.stringify({ version, srcMtime: version, stagedAt: new Date().toISOString() }),
    );
    stagedRoot = dest;
    return dest;
  } catch (err) {
    // Disk full / read-only tmp / perms — run from the repo paths instead.
    console.warn(`[sharppy] stack staging failed (${err instanceof Error ? err.message : String(err)}); using repo paths`);
    stagedRoot = root;
    return root;
  }
}

/**
 * Stage the vendored python stack onto local disk; resolves to the root the
 * stack should run from (staged dir, or the repo root on fallback).
 * Promise-memoized: concurrent first requests piggyback on the same copy,
 * and the copy happens at most once per server process.
 */
export function ensureSharppyStackStaged(): Promise<string> {
  if (!stagePromise) stagePromise = stageStack();
  return stagePromise;
}

/** Effective stack root: the staged copy once staging ran, else the repo. */
function stackRoot(): string {
  return stagedRoot ?? repoRoot();
}

function sharppyEnv(): NodeJS.ProcessEnv {
  const root = stackRoot();
  const vendored = `${path.join(root, "vendor", "pylibs")}:${path.join(root, "vendor", "sharppy")}`;
  return {
    ...process.env,
    PYTHONPATH: process.env.PYTHONPATH ? `${vendored}:${process.env.PYTHONPATH}` : vendored,
    QT_QPA_PLATFORM: "offscreen",
  };
}

// ------------------------------------------------------------ availability

let probeCache: { ok: boolean; at: number } | null = null;

/** Test hook — forget the cached availability probe. */
export function resetSharppyProbeCache(): void {
  probeCache = null;
}

interface RunResult {
  code: number | null;
  stderr: string;
  timedOut: boolean;
}

function runPython(args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(PYTHON, args, { env: sharppyEnv(), stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      resolve({ code: null, stderr: String(err), timedOut: false });
      return;
    }
    let stderr = "";
    let timedOut = false;
    child.stderr?.on("data", (d: Buffer) => {
      // numpy deprecation warnings are benign; keep the tail for diagnosis.
      stderr = (stderr + d.toString("utf8")).slice(-4096);
    });
    child.stdout?.resume(); // drain — render.py logs progress on stdout
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: null, stderr: String(err), timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stderr, timedOut });
    });
  });
}

/**
 * True when python3.11 can import the vendored SHARPpy stack. A false
 * verdict means every render would fail anyway, so the route degrades
 * honestly without paying a spawn. Verdict caching is asymmetric: TRUE is
 * trusted for 30 min (a working stack rarely breaks; flapping to 503 on a
 * slow-mount probe is the production bug), FALSE only 30 s (recover fast
 * when the mount does). The probe runs against the STAGED stack once
 * staging completes, and a warm worker that has already rendered
 * successfully is itself proof of availability.
 */
export async function sharppyAvailable(nowMs = Date.now()): Promise<boolean> {
  if (workerProven && worker && !worker.dead) {
    probeCache = { ok: true, at: nowMs };
    return true;
  }
  if (probeCache) {
    const ttl = probeCache.ok ? PROBE_OK_TTL_MS : PROBE_FAIL_TTL_MS;
    if (nowMs - probeCache.at < ttl) return probeCache.ok;
  }
  // Piggyback on the in-flight staging copy, but never hold a request
  // hostage to a severely degraded mount: after STAGE_WAIT_MS probe/render
  // from the repo paths while the copy finishes in the background.
  await Promise.race([
    ensureSharppyStackStaged(),
    new Promise<void>((resolve) => setTimeout(resolve, STAGE_WAIT_MS)),
  ]);
  const res = await runPython(["-c", "import numpy, PyQt5, sharppy"], PROBE_TIMEOUT_MS);
  const ok = res.code === 0;
  probeCache = { ok, at: nowMs };
  return ok;
}

// ------------------------------------------------------------- render queue

let activeRenders = 0;
const renderQueue: Array<() => void> = [];

function acquireRenderSlot(): Promise<void> {
  if (activeRenders < MAX_CONCURRENT_RENDERS) {
    activeRenders++;
    return Promise.resolve();
  }
  return new Promise((resolve) => renderQueue.push(() => {
    activeRenders++;
    resolve();
  }));
}

function releaseRenderSlot(): void {
  activeRenders--;
  const next = renderQueue.shift();
  if (next) next();
}

// ------------------------------------------------------------- warm worker
// ONE persistent python process running scripts/sharppy/render.py --worker:
// interpreter + 286 MB of imports are paid ONCE, then each render is a
// JSON-line round trip (~1-3 s instead of ~7-13 s cold). Renders serialize
// through the worker (workerChain) — the MAX_CONCURRENT_RENDERS cap still
// governs the spawn-per-request fallback below. The worker dying must NEVER
// turn into a 503 by itself: failures restart it, two consecutive failures
// disable it permanently for this process, and every failure falls through
// to a plain spawn for that render.

interface WorkerReply {
  ok: boolean;
  error?: string;
}

interface SharppyWorker {
  child: ChildProcess;
  buf: string;
  pending: ((reply: WorkerReply | null) => void) | null;
  dead: boolean;
}

let worker: SharppyWorker | null = null;
let workerDisabled = false; // two strikes → spawn-per-request for the process
let workerFailures = 0; // consecutive failures
let workerProven = false; // a render succeeded → the stack demonstrably works
let workerChain: Promise<unknown> = Promise.resolve();

function killWorker(w: SharppyWorker): void {
  w.dead = true;
  workerProven = false;
  if (worker === w) worker = null;
  const p = w.pending;
  w.pending = null;
  if (p) p(null);
  try {
    w.child.kill("SIGKILL");
  } catch {
    // already gone
  }
}

function ensureWorker(): SharppyWorker {
  if (worker && !worker.dead) return worker;
  const child = spawn(PYTHON, [path.join(stackRoot(), "scripts", "sharppy", "render.py"), "--worker"], {
    env: sharppyEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const w: SharppyWorker = { child, buf: "", pending: null, dead: false };
  child.stdout?.on("data", (d: Buffer) => {
    w.buf += d.toString("utf8");
    let idx: number;
    while ((idx = w.buf.indexOf("\n")) >= 0) {
      const line = w.buf.slice(0, idx).trim();
      w.buf = w.buf.slice(idx + 1);
      if (!line) continue;
      let reply: WorkerReply;
      try {
        reply = JSON.parse(line) as WorkerReply;
      } catch {
        reply = { ok: false, error: `worker-protocol: ${line.slice(0, 200)}` };
      }
      const p = w.pending;
      w.pending = null;
      if (p) p(reply);
    }
  });
  child.stderr?.on("data", () => {}); // drain — never let the worker block on a full pipe
  const onDead = () => {
    w.dead = true;
    workerProven = false;
    if (worker === w) worker = null;
    const p = w.pending;
    w.pending = null;
    if (p) p(null);
  };
  child.on("error", onDead);
  child.on("close", onDead);
  worker = w;
  return w;
}

function workerRoundTrip(inputPath: string, outPath: string, timeoutMs: number): Promise<WorkerReply | null> {
  let w: SharppyWorker;
  try {
    w = ensureWorker();
  } catch {
    return Promise.resolve(null); // could not even spawn → caller falls back
  }
  return new Promise((resolve) => {
    let settled = false;
    const settle = (reply: WorkerReply | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (w.pending === settle) w.pending = null;
      resolve(reply);
    };
    const timer = setTimeout(() => {
      // Not responding: kill it so the NEXT render starts a fresh worker.
      killWorker(w);
      settle(null);
    }, timeoutMs);
    w.pending = settle;
    try {
      w.child.stdin?.write(JSON.stringify({ input: inputPath, out: outPath }) + "\n");
    } catch {
      killWorker(w);
      settle(null);
    }
  });
}

/** Serialized through the single worker — returns null on transport failure. */
function requestWorkerRender(inputPath: string, outPath: string, timeoutMs: number): Promise<WorkerReply | null> {
  if (workerDisabled) return Promise.resolve(null);
  const run = workerChain.then(() => workerRoundTrip(inputPath, outPath, timeoutMs));
  workerChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function noteWorkerSuccess(): void {
  workerFailures = 0;
  workerProven = true;
}

function noteWorkerFailure(): void {
  workerProven = false;
  workerFailures++;
  if (worker) killWorker(worker); // restart on the next render
  if (workerFailures >= 2) workerDisabled = true;
}

/** Test hook — kill the warm worker and forget its failure state. */
export function resetSharppyWorker(): void {
  if (worker) killWorker(worker);
  worker = null;
  workerDisabled = false;
  workerFailures = 0;
  workerProven = false;
  workerChain = Promise.resolve();
}

// ------------------------------------------------------------------ render

export interface SharppyRenderOptions {
  cacheDir?: string;
  timeoutMs?: number;
  nowMs?: number;
}

export type SharppyRenderResult =
  | { ok: true; png: Buffer; cache: "hit" | "miss"; latest: boolean; station: string; valid: string }
  | { ok: false; reason: string };

export function defaultSharppyCacheDir(): string {
  return process.env.SHARPPY_CACHE_DIR || path.join(os.tmpdir(), "updraft-sharppy");
}

function cacheFileName(station: string, validIso: string): string {
  return `${station}_${validIso.replace(/[^0-9A-Za-z]/g, "")}.png`;
}

/** Input document for scripts/sharppy/render.py (IEM profile shape). */
export function renderInputDoc(station: string, valid: string, latitude: number, profile: RaobProfile["profile"]) {
  return { station, valid, latitude, profile };
}

/**
 * Render one observed sounding to a SHARPpy SPCWindow PNG. `valid` omitted
 * → latest available cycle (short browser cache). Never throws; every
 * failure is { ok: false, reason }.
 */
export async function renderSharppySounding(
  station: string,
  valid?: string,
  opts: SharppyRenderOptions = {},
): Promise<SharppyRenderResult> {
  const stationMeta = RAOB_STATION_BY_ID.get(station);
  if (!stationMeta) return { ok: false, reason: "unknown-station" };
  const nowMs = opts.nowMs ?? Date.now();

  // 1. The real observed profile (latest or the explicit cycle).
  let profile: RaobProfile;
  try {
    const res = valid ? await getSounding(station, valid, nowMs) : await getLatestSounding(station, nowMs);
    profile = res.profile;
  } catch (err) {
    return { ok: false, reason: `no-sounding: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!profile.valid) profile.valid = valid ?? "";
  const validIso = normalizeValidTime(profile.valid);
  if (!validIso) return { ok: false, reason: "bad-sounding-valid" };
  const usable = profile.profile.filter((l) => l.tmpc != null && l.hght != null);
  if (usable.length < MIN_LEVELS) return { ok: false, reason: "too-few-levels" };

  // 2. Disk cache (past cycles are immutable; keyed by the RESOLVED valid).
  const cacheDir = opts.cacheDir ?? defaultSharppyCacheDir();
  const outPath = path.join(cacheDir, cacheFileName(station, validIso));
  if (existsSync(outPath)) {
    const png = await readFile(outPath);
    if (png.length > 0) {
      return { ok: true, png, cache: "hit", latest: valid == null, station, valid: validIso };
    }
  }

  // 3. Availability before paying for a render that cannot work.
  if (!(await sharppyAvailable(nowMs))) {
    return { ok: false, reason: "python-stack-unavailable" };
  }

  // 4. Render. Preferred path: the warm worker (imports paid once, renders
  // serialize through it). Any worker transport failure falls THROUGH to
  // spawn-per-request for this render — a dead worker is never by itself a
  // 503. Spawn-per-request stays queued, capped, and hard-timeout'd.
  await mkdir(cacheDir, { recursive: true });
  const tag = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  const inputPath = path.join(cacheDir, `.tmp-in-${tag}.json`);
  const tmpOut = path.join(cacheDir, `.tmp-out-${tag}.png`);
  await writeFile(inputPath, JSON.stringify(renderInputDoc(station, validIso, stationMeta.lat, profile.profile)));
  const timeoutMs = opts.timeoutMs ?? RENDER_TIMEOUT_MS;

  let rendered = false;
  try {
    const reply = await requestWorkerRender(inputPath, tmpOut, timeoutMs);
    if (reply?.ok) {
      // Trust but verify: the PNG must exist and be non-empty.
      if (existsSync(tmpOut) && statSync(tmpOut).size > 0) {
        noteWorkerSuccess();
        rendered = true;
      } else {
        noteWorkerFailure(); // claimed ok but produced nothing — untrustworthy
      }
    } else if (reply && /too-few-levels/.test(reply.error ?? "")) {
      // An honest profile rejection, not a worker crash: the fallback spawn
      // would exit 2 with the same verdict, so don't pay for it.
      await rm(tmpOut, { force: true }).catch(() => {});
      return { ok: false, reason: "too-few-levels" };
    } else {
      noteWorkerFailure();
    }

    if (!rendered) {
      await acquireRenderSlot();
      let res: RunResult;
      try {
        res = await runPython(
          [path.join(stackRoot(), "scripts", "sharppy", "render.py"), "--input", inputPath, "--out", tmpOut],
          timeoutMs,
        );
      } finally {
        releaseRenderSlot();
      }

      if (res.timedOut) {
        await rm(tmpOut, { force: true }).catch(() => {});
        return { ok: false, reason: "render-timeout" };
      }
      if (res.code === 2) {
        await rm(tmpOut, { force: true }).catch(() => {});
        return { ok: false, reason: "too-few-levels" };
      }
      if (res.code !== 0 || !existsSync(tmpOut)) {
        await rm(tmpOut, { force: true }).catch(() => {});
        const tail = res.stderr.trim().split("\n").filter(Boolean).slice(-2).join(" | ");
        return { ok: false, reason: `render-failed${tail ? `: ${tail}` : ""}` };
      }
      rendered = true;
    }
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
  }

  await rename(tmpOut, outPath).catch(async () => {
    // Cross-device tmp → fall back to copy semantics.
    await writeFile(outPath, await readFile(tmpOut));
    await rm(tmpOut, { force: true }).catch(() => {});
  });
  const png = await readFile(outPath);
  return { ok: true, png, cache: "miss", latest: valid == null, station, valid: validIso };
}

// ------------------------------------------------------------------- route

/**
 * GET /api/sharppy/sounding.png?station=KOUN[&valid=2026-08-03T00:00:00Z]
 * → authentic SHARPpy PNG, or 503 { error: "sharppy-unavailable", reason }
 * so the frontend honestly falls back to its native renderer. Register
 * BEFORE the /api/* 404 catch-all in api/boot.ts.
 */
export function registerSharppyRoutes(app: Hono<{ Bindings: HttpBindings }>) {
  app.get("/api/sharppy/sounding.png", async (c) => {
    const station = (c.req.query("station") ?? "").toUpperCase();
    const validQ = c.req.query("valid") ?? undefined;
    if (!/^[A-Z0-9]{4}$/.test(station) || !RAOB_STATION_BY_ID.has(station)) {
      return c.json({ error: "bad station" }, 400);
    }
    if (validQ != null && !normalizeValidTime(validQ)) {
      return c.json({ error: "bad valid (need an exact 00Z/12Z ISO cycle)" }, 400);
    }
    const res = await renderSharppySounding(station, validQ);
    if (!res.ok) {
      return c.json({ error: "sharppy-unavailable", reason: res.reason }, 503);
    }
    return new Response(new Uint8Array(res.png), {
      status: 200,
      headers: {
        "content-type": "image/png",
        // Past cycles are immutable; the latest cycle re-renders as new
        // observations arrive, so it gets a short 15-min cache.
        "cache-control": res.latest ? "public, max-age=900" : "public, max-age=86400, immutable",
        "x-updraft-cache": res.cache,
      },
    });
  });
}
