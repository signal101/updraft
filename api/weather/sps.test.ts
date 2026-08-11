import { afterEach, describe, expect, it, vi } from "vitest";
import { SPS_URL, getSps, parseSps, resetSpsCacheForTests } from "./sps";

const SAMPLE = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {
        wfo: "MOB",
        href: "https://mesonet.agron.iastate.edu/api/1/nwstext/202608062130-KMOB-ALZSPS-001",
        issue: "2026-08-06T20:55:00Z",
        expire: "2026-08-06T21:30:00Z",
        max_hail_size: "0.50",
        max_wind_gust: "50 MPH",
      },
      geometry: { type: "Polygon", coordinates: [[[-88.1, 30.6], [-87.9, 30.6], [-87.9, 30.4], [-88.1, 30.4], [-88.1, 30.6]]] },
    },
  ],
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSpsCacheForTests();
});

describe("parseSps", () => {
  it("passes features through with the card attributes intact", () => {
    const features = parseSps(SAMPLE);
    expect(features).toHaveLength(1);
    expect(features[0].properties.wfo).toBe("MOB");
    expect(features[0].properties.href).toContain("nwstext");
  });
  it("tolerates a missing features array (empty is a valid state)", () => {
    expect(parseSps("{}")).toEqual([]);
    expect(parseSps('{"type":"FeatureCollection"}')).toEqual([]);
  });
});

describe("getSps", () => {
  it("fetches, caches within the TTL, and reports freshness", async () => {
    const spy = vi.fn(async (_url: unknown, _init?: unknown) => new Response(SAMPLE, { status: 200 }));
    vi.stubGlobal("fetch", spy);
    const a = await getSps();
    const b = await getSps();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe(SPS_URL);
    expect(a.geojson.features).toHaveLength(1);
    expect(a.stale).toBe(false);
    expect(b.fetchedAt).toBe(a.fetchedAt);
  });
  it("serves last-good stale on upstream failure inside the retention window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 6, 20, 0, 0));
    const spy = vi.fn().mockResolvedValue(new Response(SAMPLE, { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await getSps(); // seeds fresh cache + last-good
    vi.setSystemTime(Date.UTC(2026, 7, 6, 20, 3, 0)); // past the 2-min TTL
    spy.mockRejectedValueOnce(new Error("iem down"));
    const out = await getSps();
    expect(out.stale).toBe(true);
    expect(out.geojson.features).toHaveLength(1);
  });
  it("throws when upstream fails with no last-good", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 503 })));
    await expect(getSps()).rejects.toThrow("503");
  });
});
