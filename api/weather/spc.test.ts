import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getSpcOutlook, getSpcWatches, outlookUrl, parseWatchesRss, watchKind, SPC_WATCHES_RSS_URL } from "./spc";
import { UpstreamCore } from "./upstream";

const outlookJson = readFileSync(new URL("./__fixtures__/spc-day1otlk_torn.geojson", import.meta.url), "utf8");
const rssXml = readFileSync(new URL("./__fixtures__/spc-watches.xml", import.meta.url), "utf8");

describe("outlookUrl", () => {
  it("builds day1 urls per type", () => {
    expect(outlookUrl("torn")).toBe("https://www.spc.noaa.gov/products/outlook/day1otlk_torn.lyr.geojson");
    expect(outlookUrl("cat")).toContain("day1otlk_cat.lyr.geojson");
  });
});

describe("getSpcOutlook (live fixture via fake fetch)", () => {
  it("passes geojson through and surfaces ISSUE/VALID at top level", async () => {
    const core = new UpstreamCore(async () => new Response(outlookJson, { status: 200 }));
    const res = await getSpcOutlook("torn", 1, core);
    expect(res.geojson.type).toBe("FeatureCollection");
    expect(res.geojson.features.length).toBeGreaterThan(0);
    expect(res.issue).toBe("202608021949");
    expect(res.valid).toBe("202608022000");
    expect(res.stale).toBe(false);
    const props = res.geojson.features[0].properties;
    expect(props).toHaveProperty("DN");
    expect(props).toHaveProperty("fill");
  });
});

describe("parseWatchesRss", () => {
  it("parses live fixture items with kind classification", () => {
    const watches = parseWatchesRss(rssXml);
    expect(watches.length).toBe(1);
    expect(watches[0].title).toContain("No watches are valid");
    expect(watches[0].kind).toBe("other");
    expect(watches[0].link).toMatch(/^https?:/);
  });

  it("returns an empty array for a feed with zero items", () => {
    const empty = `<?xml version="1.0"?><rss version="2.0"><channel><title>SPC</title></channel></rss>`;
    expect(parseWatchesRss(empty)).toEqual([]);
  });

  it("classifies tornado and severe watches by title", () => {
    const xml = `<rss><channel>
      <item><title>Tornado Watch 123</title><link>https://www.spc.noaa.gov/products/watch/ww0123.html</link><pubDate>Mon, 03 Aug 2026 18:00:00 +0000</pubDate></item>
      <item><title>Severe Thunderstorm Watch 456</title><link>https://www.spc.noaa.gov/products/watch/ww0456.html</link></item>
    </channel></rss>`;
    const watches = parseWatchesRss(xml);
    expect(watches).toHaveLength(2);
    expect(watches[0].kind).toBe("tornado");
    expect(watches[0].pubDate).toContain("2026");
    expect(watches[1].kind).toBe("severe");
    expect(watches[1].pubDate).toBeUndefined();
  });

  it("decodes CDATA and entities", () => {
    const xml = `<rss><channel><item><title><![CDATA[Tornado Watch 5 & more]]></title><link>https://x/ww5</link></item></channel></rss>`;
    expect(parseWatchesRss(xml)[0].title).toBe("Tornado Watch 5 & more");
  });
});

describe("watchKind", () => {
  it("matches case-insensitively", () => {
    expect(watchKind("TORNADO WATCH 1")).toBe("tornado");
    expect(watchKind("Severe Thunderstorm Watch 2")).toBe("severe");
    expect(watchKind("Mesoscale Discussion 100")).toBe("other");
  });
});

describe("getSpcWatches (live fixture via fake fetch)", () => {
  it("returns watches array", async () => {
    const core = new UpstreamCore(async (url) => {
      expect(url).toBe(SPC_WATCHES_RSS_URL);
      return new Response(rssXml, { status: 200 });
    });
    const res = await getSpcWatches(core);
    expect(res.watches).toHaveLength(1);
    expect(res.fetchedAt).toMatch(/^\d{4}-/);
  });
});
