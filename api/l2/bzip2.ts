// Synchronous bzip2 decoder on the bzip2-wasm (misterhat) WASM build of the
// reference C bzip2 1.0.8 — the fast-path replacement for seek-bzip (pure
// JS). Byte-for-byte identical output (the algorithm is the reference
// implementation, just compiled to WASM instead of interpreted JS).
//
// Why hand-rolled instantiation instead of the package's own loader:
//  - decoder.ts is SYNCHRONOUS (decode tests call it straight through), and
//    every emscripten MODULARIZE loader initializes asynchronously. Node has
//    no browser-style sync-compile size cap, so `new WebAssembly.Module`
//    from bytes is cheap (~1 ms for this 87 KB module) and fully sync.
//  - The decoder ships inside dist/l2-decode-worker.mjs, a bare esbuild
//    Node worker bundle — the .wasm bytes MUST come from fs.readFileSync of
//    a require.resolve'd path (no fetch/URL, no __dirname hacks, and no
//    static import that esbuild would try to bundle).
//  - The wasm imports are the tiny emscripten baseline set (memcpy, heap
//    resize, wasi fd stubs) implemented below; the decode entry point is the
//    classic BZ2_bzBuffToBuffDecompress(dest, &destLen, src, srcLen, 0, 0).
//
// Instantiation is ONCE at module scope (never per-call compile).

import * as fs from "node:fs";
import { createRequire } from "node:module";

interface Bz2Exports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  malloc(size: number): number;
  free(ptr: number): void;
  BZ2_bzBuffToBuffDecompress(
    dest: number,
    destLenPtr: number,
    src: number,
    srcLen: number,
    small: number,
    verbosity: number,
  ): number;
}

const BZ_OUTBUFF_FULL = -8;

function instantiate(): Bz2Exports {
  const require = createRequire(import.meta.url);
  const wasmPath = require.resolve("bzip2-wasm/bzip2-1.0.8/bzip2.wasm");
  const bytes = fs.readFileSync(wasmPath);
  let memory: WebAssembly.Memory | null = null;
  const heap8 = () => new Uint8Array(memory!.buffer);
  const module = new WebAssembly.Module(bytes);
  const instance = new WebAssembly.Instance(module, {
    env: {
      exit(code: number) {
        throw new Error(`bzip2 wasm exit(${code})`);
      },
      emscripten_memcpy_big(dest: number, src: number, num: number): number {
        heap8().copyWithin(dest, src, src + num);
        return dest;
      },
      emscripten_resize_heap(requested: number): number {
        const pages = Math.ceil((requested - memory!.buffer.byteLength) / 65536);
        try {
          memory!.grow(pages);
          return 1;
        } catch {
          return 0;
        }
      },
    },
    wasi_snapshot_preview1: {
      // bzip2 never writes at verbosity 0; satisfy the ABI anyway.
      fd_write(_fd: number, iov: number, iovcnt: number, pwritten: number): number {
        const dv = new DataView(memory!.buffer);
        let total = 0;
        for (let i = 0; i < iovcnt; i++) total += dv.getUint32(iov + i * 8 + 4, true);
        dv.setUint32(pwritten, total, true);
        return 0;
      },
      fd_seek(): number {
        return 0;
      },
      fd_close(): number {
        return 0;
      },
    },
  });
  const exports = instance.exports as unknown as Bz2Exports;
  memory = exports.memory;
  exports.__wasm_call_ctors();
  return exports;
}

const bz2 = instantiate();

/** Decode one bzip2 stream. Throws on corrupt/truncated input (the caller's
 * false-magic greedy-extension loop depends on that). Byte-identical to
 * seek-bzip's decode for the same input. */
export function decode(input: Uint8Array): Buffer {
  const srcPtr = bz2.malloc(input.length);
  if (srcPtr === 0) throw new Error("bzip2 wasm: out of memory (src)");
  // Never hold a heap view across an allocation — malloc may grow memory.
  new Uint8Array(bz2.memory.buffer, srcPtr, input.length).set(input);
  try {
    // Radar chunks decompress ~3-4×; start generous and double on
    // BZ_OUTBUFF_FULL instead of paying a size probe.
    let destCap = Math.max(input.length * 8, 1 << 20);
    for (;;) {
      const destPtr = bz2.malloc(destCap);
      const lenPtr = bz2.malloc(4);
      if (destPtr === 0 || lenPtr === 0) throw new Error("bzip2 wasm: out of memory (dest)");
      try {
        new DataView(bz2.memory.buffer).setUint32(lenPtr, destCap, true);
        const rc = bz2.BZ2_bzBuffToBuffDecompress(destPtr, lenPtr, srcPtr, input.length, 0, 0);
        if (rc === 0) {
          const outLen = new DataView(bz2.memory.buffer).getUint32(lenPtr, true);
          return Buffer.from(bz2.memory.buffer.slice(destPtr, destPtr + outLen));
        }
        if (rc !== BZ_OUTBUFF_FULL) throw new Error(`bzip2 decode failed (rc=${rc})`);
        destCap *= 2;
      } finally {
        bz2.free(destPtr);
        bz2.free(lenPtr);
      }
    }
  } finally {
    bz2.free(srcPtr);
  }
}
