import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alertsUrl, getAlerts, pointLabel, ttlFromExpires, NWS_ALERTS_URL } from "./nws";
import { UpstreamCore } from "./upstream";
import { dedupeAlerts } from "@/lib/alerts";

const alertsJson = readFileSync(new URL("./__fixtures__/nws-alerts.geojson", import.meta.url), "utf8");

describe("alertsUrl", () => {
  it("omits event param when absent and never sends limit", () => {
    expect(alertsUrl()).toBe(NWS_ALERTS_URL);
    expect(alertsUrl()).not.toContain("limit");
  });
  it("encodes event when given", () => {
    expect(alertsUrl("Tornado Warning")).toBe(`${NWS_ALERTS_URL}?event=Tornado%20Warning`);
    expect(alertsUrl("Severe Thunderstorm Watch")).toContain("Severe%20Thunderstorm%20Watch");
  });
  it("supports point=LAT,LON rounded to 2 decimals, never with limit", () => {
    expect(alertsUrl(undefined, { lat: 36.0834, lon: -87.3871 })).toBe(
      `${NWS_ALERTS_URL}?point=36.08,-87.39`,
    );
    expect(alertsUrl("Tornado Warning", { lat: 36.0834, lon: -87.3871 })).toBe(
      `${NWS_ALERTS_URL}?event=Tornado%20Warning&point=36.08,-87.39`,
    );
    expect(alertsUrl(undefined, { lat: 36.08, lon: -87.39 })).not.toContain("limit");
  });
  it("rounds cache-key coords so sub-km jitter shares one cache entry", () => {
    expect(pointLabel({ lat: 36.0834, lon: -87.3871 })).toBe(pointLabel({ lat: 36.0849, lon: -87.3862 }));
  });
});

describe("ttlFromExpires", () => {
  it("respects upstream Expires when beyond the floor", () => {
    const now = Date.parse("2026-08-03T12:00:00Z");
    const h = new Headers({ expires: "2026-08-03T12:05:00Z" });
    expect(ttlFromExpires(h, now)).toBe(300);
  });
  it("clamps short Expires to the 30s floor", () => {
    const now = Date.parse("2026-08-03T12:00:00Z");
    const h = new Headers({ expires: "2026-08-03T12:00:05Z" });
    expect(ttlFromExpires(h, now)).toBe(30);
  });
  it("returns null when header missing or unparsable", () => {
    expect(ttlFromExpires(new Headers())).toBeNull();
    expect(ttlFromExpires(new Headers({ expires: "junk" }))).toBeNull();
  });
});

describe("getAlerts (live fixture via fake fetch)", () => {
  it("returns features with expected properties and null-geometry entries", async () => {
    const core = new UpstreamCore(async () => new Response(alertsJson, { status: 200 }));
    const res = await getAlerts(undefined, undefined, core);
    expect(res.stale).toBe(false);
    expect(res.features.length).toBe(8);
    const withGeom = res.features.filter((f) => f.geometry !== null);
    const nullGeom = res.features.filter((f) => f.geometry === null);
    expect(withGeom.length).toBeGreaterThan(0);
    expect(nullGeom.length).toBeGreaterThan(0); // zone-based products: geometry null
    const tornado = res.features.find((f) => f.properties.event === "Tornado Warning");
    expect(tornado).toBeDefined();
    expect(typeof tornado!.properties.id).toBe("string");
  });
});

describe("dedupeAlerts", () => {
  const mk = (id: string, over: Record<string, string> = {}) => ({
    geometry: null,
    properties: {
      id,
      event: "Small Craft Advisory",
      senderName: "NWS Nashville TN",
      expires: "2026-08-03T20:00:00Z",
      headline: "Small Craft Advisory remains in effect",
      ...over,
    },
  });

  it("folds identical alerts issued for multiple zones into one card", () => {
    const zones = [mk("a"), mk("b"), mk("c")];
    const out = dedupeAlerts(zones);
    expect(out).toHaveLength(1);
    expect(out[0].feature.properties.id).toBe("a");
    expect(out[0].extraAreas).toBe(2);
  });

  it("keeps distinct events / expiries separate and preserves order", () => {
    const out = dedupeAlerts([
      mk("a", { event: "Tornado Warning" }),
      mk("b"),
      mk("c", { expires: "2026-08-03T21:00:00Z" }),
      mk("d"),
    ]);
    expect(out.map((d) => d.feature.properties.id)).toEqual(["a", "b", "c"]);
    expect(out[1].extraAreas).toBe(1);
    expect(out[0].extraAreas).toBe(0);
  });

  it("returns an empty list for empty input", () => {
    expect(dedupeAlerts([])).toEqual([]);
  });
});
