// TDS download tests — v14 Wave 4 parallel ranged download. TDS throttles
// per connection, so volumes pull as 4 MB chunks over 6 connections when
// the fileServer honors Range (206), with a legacy single-shot fallback
// when it ignores Range (200).

import { describe, expect, it } from "vitest";
import {
  CHUNK_TIMEOUT_MS,
  downloadVolume,
  MAX_VOLUME_BYTES,
  parseContentRangeTotal,
  VOLUME_CHUNK_BYTES,
} from "./tds";

function makeVolume(total: number): Uint8Array {
  const buf = new Uint8Array(total);
  for (let i = 0; i < total; i++) buf[i] = (i * 31 + 7) & 0xff;
  return buf;
}

/** Mock fetch that honors Range like the TDS fileServer (206 + Content-Range). */
function rangeFetch(volume: Uint8Array, seen: string[]): typeof fetch {
  return (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
    const range = init?.headers?.Range ?? "";
    seen.push(range);
    const m = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!m) {
      return new Response(volume.slice().buffer, { status: 200 });
    }
    const start = Number(m[1]);
    const end = Math.min(Number(m[2]), volume.byteLength - 1);
    return new Response(volume.slice(start, end + 1).buffer, {
      status: 206,
      headers: { "content-range": `bytes ${start}-${end}/${volume.byteLength}` },
    });
  }) as unknown as typeof fetch;
}

describe("parseContentRangeTotal", () => {
  it("parses a well-formed Content-Range", () => {
    expect(parseContentRangeTotal("bytes 0-4194303/6597809")).toBe(6597809);
    expect(parseContentRangeTotal("bytes 4194304-6597808/6597809")).toBe(6597809);
  });
  it("rejects junk", () => {
    expect(parseContentRangeTotal(null)).toBeNull();
    expect(parseContentRangeTotal("bytes */123")).toBeNull();
    expect(parseContentRangeTotal("bytes 0-99/0")).toBeNull();
    expect(parseContentRangeTotal("nope")).toBeNull();
  });
});

describe("downloadVolume — parallel ranged path", () => {
  it("assembles a multi-chunk volume from parallel 206 parts", async () => {
    const volume = makeVolume(VOLUME_CHUNK_BYTES * 2 + 123_456); // ~8.1 MB → 3 parts
    const seen: string[] = [];
    const out = await downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", {
      fetchImpl: rangeFetch(volume, seen),
    });
    expect(out.byteLength).toBe(volume.byteLength);
    expect(Buffer.from(out).equals(Buffer.from(volume))).toBe(true);
    // Probe + 2 remaining chunks, all ranged.
    expect(seen[0]).toBe(`bytes=0-${VOLUME_CHUNK_BYTES - 1}`);
    expect(seen).toContain(`bytes=${VOLUME_CHUNK_BYTES}-${VOLUME_CHUNK_BYTES * 2 - 1}`);
    expect(seen).toContain(`bytes=${VOLUME_CHUNK_BYTES * 2}-${volume.byteLength - 1}`);
    expect(seen.length).toBe(3);
  });

  it("serves a sub-chunk volume from the probe alone (no extra fetches)", async () => {
    const volume = makeVolume(1_000_000);
    const seen: string[] = [];
    const out = await downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", {
      fetchImpl: rangeFetch(volume, seen),
    });
    expect(out.byteLength).toBe(volume.byteLength);
    expect(Buffer.from(out).equals(Buffer.from(volume))).toBe(true);
    expect(seen.length).toBe(1);
  });

  it("fans the chunks out CONCURRENTLY (overlap proof)", async () => {
    const volume = makeVolume(VOLUME_CHUNK_BYTES * 3); // 4 parts → 3 remaining
    let inFlight = 0;
    let maxInFlight = 0;
    const hanging = (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
      const range = init?.headers?.Range ?? "";
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!m) return new Response(volume.slice().buffer, { status: 200 });
      const start = Number(m[1]);
      const end = Math.min(Number(m[2]), volume.byteLength - 1);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 30));
      inFlight--;
      return new Response(volume.slice(start, end + 1).buffer, {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${volume.byteLength}` },
      });
    }) as unknown as typeof fetch;
    const out = await downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: hanging });
    expect(out.byteLength).toBe(volume.byteLength);
    expect(maxInFlight).toBeGreaterThan(1); // sequential pulls could never overlap
  });
});

describe("downloadVolume — fallbacks and failures", () => {
  it("falls back to single-shot when the server ignores Range (200)", async () => {
    const volume = makeVolume(2_000_000);
    const plain = (async () =>
      new Response(volume.slice().buffer, { status: 200 })) as unknown as typeof fetch;
    const out = await downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: plain });
    expect(Buffer.from(out).equals(Buffer.from(volume))).toBe(true);
  });

  it("throws on HTTP error status", async () => {
    const notFound = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    await expect(
      downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: notFound }),
    ).rejects.toThrow("TDS volume responded 404");
  });

  it("throws on oversize via Content-Range total", async () => {
    const huge = (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
      void init;
      return new Response(new Uint8Array(8).buffer, {
        status: 206,
        headers: { "content-range": `bytes 0-7/${MAX_VOLUME_BYTES + 1}` },
      });
    }) as unknown as typeof fetch;
    await expect(
      downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: huge }),
    ).rejects.toThrow("oversize");
  });

  it("heals a one-shot chunk failure via the fresh-connection retry", async () => {
    const volume = makeVolume(VOLUME_CHUNK_BYTES + 500_000);
    let failedOnce = false;
    const flaky = (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
      const range = init?.headers?.Range ?? "";
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)!;
      const start = Number(m[1]);
      const end = Math.min(Number(m[2]), volume.byteLength - 1);
      // First chunk AFTER the probe dies once (timeout-shaped abort).
      if (start > 0 && !failedOnce) {
        failedOnce = true;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      return new Response(volume.slice(start, end + 1).buffer, {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${volume.byteLength}` },
      });
    }) as unknown as typeof fetch;
    const out = await downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: flaky });
    expect(Buffer.from(out).equals(Buffer.from(volume))).toBe(true);
    expect(failedOnce).toBe(true);
  });

  it("throws on a short chunk (no silent holes in the volume)", async () => {
    const volume = makeVolume(VOLUME_CHUNK_BYTES + 500_000);
    const shorty = (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
      const range = init?.headers?.Range ?? "";
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)!;
      const start = Number(m[1]);
      const end = Math.min(Number(m[2]), volume.byteLength - 1);
      const body = volume.slice(start, end + 1);
      return new Response(body.slice(0, Math.max(0, body.byteLength - 100)).buffer, {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${volume.byteLength}` },
      });
    }) as unknown as typeof fetch;
    await expect(
      downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: shorty }),
    ).rejects.toThrow("chunk short");
  });

  it("throws when a 206 carries no usable Content-Range", async () => {
    const broken = (async () =>
      new Response(new Uint8Array(16).buffer, { status: 206 })) as unknown as typeof fetch;
    await expect(
      downloadVolume("nexrad/level2/IDD/KXXX/20260804/x.ar2v", { fetchImpl: broken }),
    ).rejects.toThrow("Content-Range");
  });
});

describe("chunk policy constants", () => {
  it("per-chunk timeout covers worst-observed TDS throughput", () => {
    // 4 MB at 50 KB/s ≈ 80 s — the chunk timeout must exceed that.
    expect(CHUNK_TIMEOUT_MS).toBeGreaterThanOrEqual(90_000);
  });
});
