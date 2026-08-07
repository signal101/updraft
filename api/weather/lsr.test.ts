import { afterEach, describe, expect, it, vi } from "vitest";
import { LSR_URL, getLsr, parseLsr, resetLsrCacheForTests } from "./lsr";

const T0 = Date.UTC(2026, 7, 3, 18, 0, 0);
const MIN = 60_000;

const SAMPLE = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {
        valid: "2026-08-03T17:42:00Z",
        type: "T",
        typetext: "TORNADO",
        magnitude: 1,
        magf: "1",
        unit: "EF",
        city: "2 NNE EL RENO",
        county: "CANADIAN",
        state: "OK",
        source: "TRAINED SPOTTER",
        wfo: "OUN",
        remark: "BRIEF TOUCHDOWN",
      },
      geometry: { type: "Point", coordinates: [-97.9, 35.6] },
    },
  ],
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetLsrCacheForTests();
});

describe("parseLsr", () => {
  it("passes features through and tolerates a missing features array", () => {
    const features = parseLsr(SAMPLE);
    expect(features).toHaveLength(1);
    expect(features[0].properties.typetext).toBe("TORNADO");
    expect(parseLsr("{}")).toEqual([]);
  });
});

describe("getLsr", () => {
  it("fetches IEM lsr.geojson and caches inside the 10-min TTL", async () => {
    const fetchMock = vi.fn(async (_input: unknown, _init?: unknown) => new Response(SAMPLE, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const first = await getLsr(T0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(LSR_URL);
    expect(first.stale).toBe(false);
    expect(first.geojson.features).toHaveLength(1);
    const second = await getLsr(T0 + 5 * MIN); // within TTL → no refetch
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it("serves last-good with stale=true when the upstream fails past the TTL", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(SAMPLE, { status: 200 })));
    const good = await getLsr(T0);
    // 20 min later: TTL cache expired, last-good (60 min) still valid.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 503 })));
    const res = await getLsr(T0 + 20 * MIN);
    expect(res.stale).toBe(true);
    expect(res.geojson.features).toEqual(good.geojson.features);
    expect(res.geojson.features[0].properties.wfo).toBe("OUN");
  });

  it("throws when the upstream fails and last-good is too old", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(SAMPLE, { status: 200 })));
    await getLsr(T0);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 503 })));
    await expect(getLsr(T0 + 90 * MIN)).rejects.toThrow("503");
  });

  it("throws when the upstream fails and there is no last-good", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 503 })));
    await expect(getLsr(T0)).rejects.toThrow("503");
  });
});
