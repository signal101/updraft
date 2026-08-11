// Ambient types for pure-JS runtime deps with no bundled declarations.
declare module "seek-bzip" {
  /** Decode a bzip2 stream from a buffer. Throws on corrupt/truncated input. */
  export function decode(input: Uint8Array, output?: unknown, multistream?: boolean): Buffer;
  export const Err: Record<string, number>;
  export const version: string;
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
