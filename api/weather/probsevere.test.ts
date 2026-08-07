import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { issuedAtFromFilename, parseProbSevereIndex, getProbSevere, PROBSEVERE_INDEX_URL } from "./probsevere";
import { UpstreamCore } from "./upstream";

const indexHtml = readFileSync(new URL("./__fixtures__/probsevere-index.html", import.meta.url), "utf8");
const probsevereJson = readFileSync(new URL("./__fixtures__/probsevere.json", import.meta.url), "utf8");

describe("parseProbSevereIndex (live fixture)", () => {
  it("finds the newest MRMS_PROBSEVERE file and parses issuedAt (UTC)", () => {
    const entry = parseProbSevereIndex(indexHtml);
    expect(entry).not.toBeNull();
    expect(entry!.filename).toMatch(/^MRMS_PROBSEVERE_\d{8}_\d{6}\.json$/);
    // Newest in fixture is the lexicographic max
    expect(entry!.filename).toBe("MRMS_PROBSEVERE_20260802_233439.json");
    expect(entry!.issuedAt).toBe("2026-08-02T23:34:39.000Z");
  });

  it("returns null when no files are listed", () => {
    expect(parseProbSevereIndex("<html><body>empty</body></html>")).toBeNull();
  });
});

describe("issuedAtFromFilename", () => {
  it("parses filename timestamp as UTC", () => {
    expect(issuedAtFromFilename("MRMS_PROBSEVERE_20260803_120000.json")).toBe("2026-08-03T12:00:00.000Z");
  });
  it("throws on unrecognized names", () => {
    expect(() => issuedAtFromFilename("random.json")).toThrow(/unrecognized/);
  });
});

describe("getProbSevere (live fixtures via fake fetch)", () => {
  it("passes GeoJSON through with properties intact", async () => {
    const core = new UpstreamCore(async (url) => {
      if (url === PROBSEVERE_INDEX_URL) return new Response(indexHtml, { status: 200 });
      return new Response(probsevereJson, { status: 200 });
    });
    const res = await getProbSevere(core);
    expect(res.issuedAt).toBe("2026-08-02T23:34:39.000Z");
    expect(res.stale).toBe(false);
    expect(res.geojson.type).toBe("FeatureCollection");
    expect(res.geojson.features.length).toBeGreaterThan(0);
    const props = res.geojson.features[0].properties;
    expect(typeof props).toBe("object");
    // fixture carries string-valued ProbSevere fields elsewhere; passthrough check:
    expect(res.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("preserves string values including 'N/A' verbatim", async () => {
    const synthetic = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [] },
          properties: { ID: "1", ProbTor: "N/A", ProbSevere: "45", MESH: "N/A" },
        },
      ],
    });
    const core = new UpstreamCore(async (url) =>
      url === PROBSEVERE_INDEX_URL
        ? new Response('<a href="MRMS_PROBSEVERE_20260803_000000.json">f</a>', { status: 200 })
        : new Response(synthetic, { status: 200 }),
    );
    const res = await getProbSevere(core);
    const props = res.geojson.features[0].properties;
    expect(props.ProbTor).toBe("N/A");
    expect(props.ProbSevere).toBe("45");
    expect(props.MESH).toBe("N/A");
  });
});
