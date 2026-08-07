// worker_threads entry point for the L2 ENGINE pool — the combined
// decode+render worker (radar-speed wave). A full volume decode is ~2 s of
// pure CPU (bzip2 + message walking) and a cold 256×256 tile render is
// ~10–100 ms (LUT build + PNG encode); neither may ever run on the Hono
// event loop, so BOTH live here:
//
//   { id, kind:"register", site, stamp, lat, lon, motion,
//     bytes (ArrayBuffer, transferred), moments? }
//     → decodes + builds the renderer INSIDE this worker, keyed (site|stamp)
//       in a bounded LRU (volume-store.ts), and posts back only the small
//       L2VolumeMeta — the ~48 MB decoded volume never crosses the thread
//       boundary again.
//   { id, kind:"render", site, stamp, product, tilt, z, x, y }
//     → posts back { id, png (ArrayBuffer, transferred) | null } for a
//       rendered tile, or { id, missing:true } when the volume was evicted
//       (the manager re-registers from disk-cached bytes and retries).
//   { id, error } on failure.
//
// The pool pins (site|stamp) → worker, so the registering worker is always
// the rendering worker for that volume.
//
// Build: esbuild bundles this to dist/l2-decode-worker.mjs (see package.json
// "build"); the pool falls back to inline mode when the bundle is absent
// (vitest runs straight from TS source).

import { parentPort } from "node:worker_threads";
import { createVolumeStore } from "./volume-store";
import type { RegisterVolumeRequest, RenderTileTask } from "./volume-store";
import type { MomentName } from "./decoder";

interface RegisterJob extends Omit<RegisterVolumeRequest, "bytes" | "moments"> {
  id: number;
  kind: "register";
  bytes: ArrayBuffer;
  moments?: MomentName[];
}

interface RenderJob extends RenderTileTask {
  id: number;
  kind: "render";
}

type EngineJob = RegisterJob | RenderJob;

if (parentPort) {
  const store = createVolumeStore();
  parentPort.on("message", (job: EngineJob) => {
    try {
      if (job.kind === "register") {
        const meta = store.register({ ...job, bytes: new Uint8Array(job.bytes) });
        parentPort!.postMessage({ id: job.id, meta });
      } else {
        const out = store.render(job);
        if (out.kind === "missing") {
          parentPort!.postMessage({ id: job.id, missing: true });
        } else if (out.png) {
          // Transfer the PNG bytes back zero-copy.
          const buf = out.png.buffer.slice(out.png.byteOffset, out.png.byteOffset + out.png.byteLength) as ArrayBuffer;
          parentPort!.postMessage({ id: job.id, png: buf }, [buf]);
        } else {
          parentPort!.postMessage({ id: job.id, png: null });
        }
      }
    } catch (err) {
      parentPort!.postMessage({
        id: job.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
