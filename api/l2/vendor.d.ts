// Ambient types for pure-JS runtime deps with no bundled declarations.

// Minimal WebAssembly typing — the server tsconfig lib is ES2022-only (no
// DOM), but bzip2.ts instantiates a WASM module directly.
declare namespace WebAssembly {
  class Module {
    constructor(bytes: Uint8Array);
  }
  class Instance {
    constructor(module: Module, imports?: Record<string, Record<string, (...args: number[]) => number>>);
    readonly exports: Record<string, unknown>;
  }
  class Memory {
    readonly buffer: ArrayBuffer;
    grow(delta: number): number;
  }
}

declare module "pngjs" {
  export interface PngOptions {
    width?: number;
    height?: number;
    bitDepth?: 8 | 16;
    colorType?: 0 | 2 | 3 | 4 | 6;
  }
  export class PNG {
    constructor(opts?: PngOptions);
    width: number;
    height: number;
    data: Buffer;
    static sync: {
      write(png: PNG, options?: { deflateLevel?: number; filterType?: number; colorType?: number }): Buffer;
      read(buf: Buffer): PNG;
    };
  }
}
