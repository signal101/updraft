// L2 ENGINE pool (combined decode + render) — the radar-speed rewrite of
// the old decode-only pool. Two task kinds:
//
//   register(bytes, moments) → decode + build the tile renderer INSIDE a
//     worker, keyed (site|stamp); only the small L2VolumeMeta crosses back.
//   render(site, stamp, product, tilt, z, x, y) → PNG bytes back.
//
// Why: a cold tile render is 10–100 ms of pure CPU and a zoom burst fires
// 20–40 of them — run on the Hono thread that serialized into seconds of
// event-loop blocking that stalled EVERY API. Now renders run across the
// worker pool (default size 2: one new volume per site per ~5 min plus tile
// bursts), and the tile route is fully async.
//
// Routing: a moment-filtered register (loop back-frames) is pinned to ONE
// worker by (site|stamp) hash — decode CPU is never duplicated. A
// full-moment register MAY broadcast (`replicate`) to every worker so zoom
// bursts fan out — the manager no longer uses this (v14 Wave 4: 2× decode
// CPU + 2× renderer RAM per poll cycle on a small container was not worth
// it; warm renders are ~6 ms so one worker serves bursts fine). Queue
// discipline per lane: renders first (interactive), then priority:"high"
// registers (interactive latest-volume loads), then normal FIFO (loop
// prefetch). Render tasks route to any worker known to hold the volume
// (idle first); each worker keeps a bounded LRU of volumes (volume-store.ts,
// cap 8/worker) and an evicted volume answers { kind:"missing" } so the
// manager can re-register it from the disk-cached bytes on demand.
//
// Zero-copy: register transfers the raw bytes ArrayBuffer in; render
// transfers the PNG ArrayBuffer out.
//
// Worker resolution: the production bundle ships dist/l2-decode-worker.mjs
// next to dist/boot.js (esbuild, package.json "build"). When that file does
// not exist — vitest runs straight from TS source — the pool transparently
// runs INLINE (same async queue semantics, same volume-store code, just on
// the main thread), so tests exercise identical manager behavior without a
// build step.

import * as fs from "node:fs";
import os from "node:os";
import { Worker } from "node:worker_threads";
import { createVolumeStore } from "./volume-store";
import type {
  L2VolumeMeta,
  RegisterVolumeRequest,
  RenderTileOutcome,
  RenderTileTask,
  VolumeStore,
} from "./volume-store";

export type {
  L2CutMeta,
  L2VolumeMeta,
  RegisterVolumeRequest,
  RenderTileOutcome,
  RenderTileTask,
} from "./volume-store";
export { VOLUME_STORE_CAP } from "./volume-store";

export interface EngineImpl {
  register(req: RegisterVolumeRequest): L2VolumeMeta | Promise<L2VolumeMeta>;
  render(req: RenderTileTask): RenderTileOutcome | Promise<RenderTileOutcome>;
}

export interface EnginePool {
  register(req: RegisterVolumeRequest): Promise<L2VolumeMeta>;
  render(req: RenderTileTask): Promise<RenderTileOutcome>;
  /** In-flight + queued job count (diagnostics / tests). */
  readonly pending: number;
  readonly mode: "worker" | "inline";
  close(): Promise<void>;
}

export interface EnginePoolOptions {
  size?: number;
  /** Override the worker file (default: ./l2-decode-worker.mjs next to the
   * running module, or L2_DECODE_WORKER env). Missing file → inline mode. */
  workerFile?: string;
  /** Per-worker volume LRU cap (default 8, volume-store.ts). */
  volumeCap?: number;
  /** Injectable engine implementation (tests) — forces inline mode. */
  impl?: EngineImpl;
}

function defaultWorkerFile(): string {
  if (process.env.L2_DECODE_WORKER) return process.env.L2_DECODE_WORKER;
  return new URL("./l2-decode-worker.mjs", import.meta.url).pathname;
}

/** Stable pin: a key (SITE id for lane assignment — v14 Wave 8) → worker
 * slot index. */
function pinOf(key: string, size: number): number {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0;
  return (h >>> 0) % size;
}

/** Default pool size from available parallelism (min 2, max 4), reserving
 * one core for the main event loop. v14 Wave 8: the old fixed size of 2
 * thrashed — with per-worker volume stores and (site|stamp) hashing, two
 * active sites' 12-frame loops scattered across two lanes and every other
 * frame paid a ~2 s re-decode + 7–16 MB re-transfer. */
export function defaultEnginePoolSize(parallelism: number = os.availableParallelism()): number {
  const n = Number.isFinite(parallelism) && parallelism > 0 ? Math.floor(parallelism) : 2;
  return Math.min(4, Math.max(2, n - 1));
}

type Task =
  | { kind: "register"; req: RegisterVolumeRequest; broadcast: boolean }
  | { kind: "render"; req: RenderTileTask };

interface Job {
  task: Task;
  pin: number;
  resolve: (v: L2VolumeMeta | RenderTileOutcome) => void;
  reject: (e: Error) => void;
}

export function createEnginePool(opts: EnginePoolOptions = {}): EnginePool {
  const size = Math.max(1, opts.size ?? 2);
  const workerFile = opts.workerFile ?? defaultWorkerFile();
  const inlineStore: VolumeStore | null = opts.impl ? null : createVolumeStore(opts.volumeCap);
  const inlineImpl: EngineImpl =
    opts.impl ??
    {
      register: (req) => inlineStore!.register(req),
      render: (req) => inlineStore!.render(req),
    };
  const useWorkers = !opts.impl && fs.existsSync(workerFile);

  const queues: Job[][] = Array.from({ length: size }, () => []);
  let active = 0; // inline mode in-flight
  let nextId = 1;
  let closed = false;

  interface WorkerSlot {
    worker: Worker;
    busy: boolean;
    jobId: number;
    /** (site|stamp) keys this worker is known to hold (render routing). */
    keys: Set<string>;
  }
  const slots: Array<WorkerSlot | null> = Array.from({ length: size }, () => null);
  const byId = new Map<number, Job>();

  const taskKey = (task: Task): string => `${task.req.site}|${task.req.stamp}`;

  /** Next job for a lane: RENDERS FIRST — tile requests are interactive
   * (10–100 ms each) while registers are background (loop prefetch, ~2 s
   * each); letting prefetch decodes cut ahead of a zoom burst was the
   * shared-pool starvation regression. Then HIGH-PRIORITY registers (an
   * interactive latest-volume load — v14 Wave 4: a cold site's register
   * used to FIFO-queue behind another site's loop-prefetch decodes on the
   * shared lanes → "local radar takes minutes"). Normal registers drain
   * FIFO whenever nothing interactive is pending. */
  function takeJob(queue: Job[]): Job | undefined {
    const ri = queue.findIndex((j) => j.task.kind === "render");
    if (ri >= 0) return queue.splice(ri, 1)[0];
    const hi = queue.findIndex(
      (j) => j.task.kind === "register" && j.task.req.priority === "high",
    );
    return queue.splice(hi >= 0 ? hi : 0, 1)[0];
  }

  /** Render routing: any worker KNOWN to hold the volume — idle first, then
   * least-loaded; none → the site's pinned worker (it will answer "missing"
   * and the manager re-registers it there). */
  function renderPin(key: string, site: string): number {
    let best = -1;
    let bestLoad = Infinity;
    for (let i = 0; i < size; i++) {
      const s = slots[i];
      if (!s || !s.keys.has(key)) continue;
      const load = queues[i].length + (s.busy ? 1 : 0);
      if (load === 0) return i;
      if (load < bestLoad) {
        bestLoad = load;
        best = i;
      }
    }
    return best >= 0 ? best : pinOf(site, size);
  }

  function pumpInline(pin: number): void {
    const queue = queues[pin];
    while (!closed && active < size && queue.length > 0) {
      const job = takeJob(queue)!;
      active++;
      const task = job.task;
      Promise.resolve()
        .then(() => (task.kind === "register" ? inlineImpl.register(task.req) : inlineImpl.render(task.req)))
        .then(
          (v) => {
            active--;
            job.resolve(v as L2VolumeMeta | RenderTileOutcome);
            pumpInline(pin);
          },
          (e) => {
            active--;
            job.reject(e instanceof Error ? e : new Error(String(e)));
            pumpInline(pin);
          },
        );
    }
  }

  function spawnSlot(pin: number): WorkerSlot {
    const worker = new Worker(workerFile);
    const slot: WorkerSlot = { worker, busy: false, jobId: 0, keys: new Set() };
    worker.on(
      "message",
      (msg: { id: number; meta?: L2VolumeMeta; png?: ArrayBuffer | null; missing?: boolean; error?: string }) => {
        const job = byId.get(msg.id);
        byId.delete(msg.id);
        slot.busy = false;
        if (job) {
          if (msg.error) {
            job.reject(new Error(msg.error));
          } else if (job.task.kind === "register") {
            slot.keys.add(taskKey(job.task));
            job.resolve(msg.meta as L2VolumeMeta);
          } else if (msg.missing) {
            slot.keys.delete(taskKey(job.task));
            job.resolve({ kind: "missing" } satisfies RenderTileOutcome);
          } else {
            const png = msg.png ? Buffer.from(msg.png) : null;
            job.resolve({ kind: "ok", png } satisfies RenderTileOutcome);
          }
        }
        pumpWorkers(pin);
      },
    );
    worker.on("error", (err) => {
      // Fail the in-flight job; queued jobs retry on a fresh worker.
      slot.busy = false;
      const job = byId.get(slot.jobId);
      byId.delete(slot.jobId);
      if (job) job.reject(err);
      const i = slots.indexOf(slot);
      if (i >= 0) slots[i] = null;
      pumpWorkers(pin);
    });
    return slot;
  }

  function pumpWorkers(pin: number): void {
    const queue = queues[pin];
    if (closed || queue.length === 0) return;
    let slot = slots[pin];
    if (!slot) {
      slot = spawnSlot(pin);
      slots[pin] = slot;
    }
    if (slot.busy) return;
    const job = takeJob(queue)!;
    const id = nextId++;
    byId.set(id, job);
    slot.busy = true;
    slot.jobId = id;
    if (job.task.kind === "register") {
      // Transfer the bytes (zero-copy); the requester gives up its buffer.
      const req = job.task.req;
      const buf = req.bytes.buffer.slice(
        req.bytes.byteOffset,
        req.bytes.byteOffset + req.bytes.byteLength,
      ) as ArrayBuffer;
      slot.worker.postMessage(
        {
          id,
          kind: "register",
          site: req.site,
          stamp: req.stamp,
          lon: req.lon,
          lat: req.lat,
          motion: req.motion,
          bytes: buf,
          moments: req.moments,
        },
        [buf],
      );
    } else {
      slot.worker.postMessage({ id, kind: "render", ...job.task.req });
    }
  }

  function enqueueAt(task: Task, pin: number): Promise<L2VolumeMeta | RenderTileOutcome> {
    if (closed) return Promise.reject(new Error("engine pool closed"));
    return new Promise((resolve, reject) => {
      queues[pin].push({ task, pin, resolve, reject });
      if (useWorkers) pumpWorkers(pin);
      else pumpInline(pin);
    });
  }

  return {
    get pending() {
      const queued = queues.reduce((n, q) => n + q.length, 0);
      return queued + (useWorkers ? slots.filter((s) => s?.busy).length : active);
    },
    get mode() {
      return useWorkers ? "worker" : "inline";
    },
    register(req) {
      const task: Task = { kind: "register", req, broadcast: req.replicate === true };
      // v14 Wave 8: pin by SITE, not (site|stamp) — a 12-frame loop's
      // volumes then all live on ONE worker's store (cap ≥ loop frames +
      // headroom), instead of half the loop re-registering onto a second
      // worker every frame (~2 s re-decode + 7–16 MB re-transfer per frame).
      const pinned = pinOf(task.req.site, size);
      if (useWorkers && task.broadcast && size > 1) {
        // Latest (all-moments) volume → every worker, so tile bursts fan
        // out across the pool. The pinned slot's result is authoritative;
        // replica failures are survivable (renders just stay pinned).
        const replicas: Array<Promise<unknown>> = [];
        for (let i = 0; i < size; i++) {
          if (i === pinned) continue;
          replicas.push(enqueueAt(task, i).catch(() => null));
        }
        const main = enqueueAt(task, pinned) as Promise<L2VolumeMeta>;
        return Promise.all([main, ...replicas]).then(([meta]) => meta);
      }
      return enqueueAt(task, pinned) as Promise<L2VolumeMeta>;
    },
    render(req) {
      const task: Task = { kind: "render", req };
      const pin = useWorkers ? renderPin(taskKey(task), task.req.site) : pinOf(task.req.site, size);
      return enqueueAt(task, pin) as Promise<RenderTileOutcome>;
    },
    async close() {
      closed = true;
      for (const q of queues) q.length = 0;
      await Promise.all(slots.map((s) => s?.worker.terminate()));
      for (let i = 0; i < slots.length; i++) slots[i] = null;
    },
  };
}
