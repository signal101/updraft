import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlertFeature } from "../../contracts/weather";
import { joinUgcZones, ugcStatePrefix, ugcStateUrl } from "./ugc";

function zoneGeojson(ugc: string): string {
  return JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { ugc, name: "Test Zone" },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [-75, 40],
              [-74, 40],
              [-74, 41],
              [-75, 41],
              [-75, 40],
            ],
          ],
        },
      },
    ],
  });
}

function mkAlert(id: string, ugc: string[] | undefined, geometry: unknown = null): AlertFeature {
  return {
    type: "Feature",
    geometry,
    properties: {
      id,
      event: "Flash Flood Warning",
      ...(ugc ? { geocode: { UGC: ugc } } : {}),
    },
  } as AlertFeature;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ugcStatePrefix / ugcStateUrl", () => {
  it("extracts the 2-letter state prefix and rejects junk", () => {
    expect(ugcStatePrefix("NJC013")).toBe("NJ");
    expect(ugcStatePrefix("njz019")).toBe("NJ");
    expect(ugcStatePrefix("N")).toBeNull();
    expect(ugcStatePrefix("12C013")).toBeNull();
    expect(ugcStatePrefix(undefined)).toBeNull();
  });
  it("builds the IEM per-state URL", () => {
    expect(ugcStateUrl("nj")).toBe("https://mesonet.agron.iastate.edu/api/1/nws/ugcs.geojson?state=NJ");
  });
});

describe("joinUgcZones", () => {
  it("joins geometry:null alerts to zone polygons and marks zoneJoined", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("state=NJ");
      return new Response(zoneGeojson("NJC013"), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await joinUgcZones([mkAlert("a", ["NJC013", "NJZ019"])]);
    expect(out[0].geometry).not.toBeNull();
    expect((out[0].geometry as { type: string }).type).toBe("Polygon");
    expect(out[0].properties.zoneJoined).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1); // one state fetched once
  });

  it("batches distinct states into one fetch each and leaves storm polygons alone", async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requested.push(url);
        const state = /state=([A-Z]{2})/.exec(url)?.[1] ?? "";
        return new Response(zoneGeojson(`${state}C001`), { status: 200 });
      }),
    );
    const stormGeom = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
    const out = await joinUgcZones([
      mkAlert("a", ["NYC001", "NYC001"]), // dup code → still one fetch
      mkAlert("b", ["MAC001"]),
      mkAlert("c", undefined, stormGeom), // has geometry → untouched
    ]);
    expect(requested).toHaveLength(2);
    expect(new Set(requested).size).toBe(2);
    expect(out[0].properties.zoneJoined).toBe(true);
    expect(out[1].properties.zoneJoined).toBe(true);
    expect(out[2].geometry).toBe(stormGeom);
    expect(out[2].properties.zoneJoined).toBeUndefined();
  });

  it("is graceful when IEM fails: alerts returned unchanged, never dropped", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 503 })),
    );
    const alerts = [mkAlert("a", ["PAC015"]), mkAlert("b", ["MDC031"])];
    const out = await joinUgcZones(alerts);
    expect(out).toHaveLength(2);
    expect(out[0].geometry).toBeNull();
    expect(out[0].properties.zoneJoined).toBeUndefined();
  });

  it("no-ops when nothing needs joining (zero fetches)", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const storm = mkAlert("a", undefined, { type: "Point", coordinates: [0, 0] });
    const noUgc = mkAlert("b", undefined);
    const out = await joinUgcZones([storm, noUgc]);
    expect(out).toEqual([storm, noUgc]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
