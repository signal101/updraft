// Tests for the SPC ActiveWW.kmz watch-geometry parser — both the legacy
// inline-Placemark format and the NetworkLink index format verified live
// 2026-08-03 (with WW 537 active the index carried ONLY NetworkLinks, which
// the old parser silently reduced to zero polygons).

import { describe, expect, it } from "vitest";
import { parseActiveTill, parseWatchKml, parseWatchNetworkLinks } from "./spcwatch";

const INLINE_KML = `<?xml version="1.0"?>
<kml><Document>
  <Placemark>
    <name>Tornado Watch 501</name>
    <Polygon><outerBoundaryIs><LinearRing><coordinates>
      -97,35,0 -96,35,0 -96,36,0 -97,36,0 -97,35,0
    </coordinates></LinearRing></outerBoundaryIs></Polygon>
  </Placemark>
</Document></kml>`;

// Shape verified against the live feed 2026-08-03 (WW 537 active).
const NETWORKLINK_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder>
  <NetworkLink>
    <name>Severe Thunderstorm Watch 537 Active Till 20260804/0600 UTC</name>
    <description><![CDATA[https://www.spc.noaa.gov/products/watch/ww0537.html]]></description>
    <Link><href>https://www.spc.noaa.gov/products/watch/WW0537_SAW.kmz</href></Link>
  </NetworkLink>
  <NetworkLink>
    <name>Tornado Watch 539 Active Till 20260804/1200 UTC</name>
    <Link><href>https://www.spc.noaa.gov/products/watch/WW0539_SAW.kmz</href></Link>
  </NetworkLink>
  <NetworkLink>
    <name>Day 1 Convective Outlook</name>
    <Link><href>https://www.spc.noaa.gov/products/outlook/day1otlk.kmz</href></Link>
  </NetworkLink>
</Folder></Document></kml>`;

describe("parseActiveTill", () => {
  it("parses the SPC 'Active Till YYYYMMDD/HHMM UTC' stamp to ISO", () => {
    expect(parseActiveTill("Severe Thunderstorm Watch 537 Active Till 20260804/0600 UTC")).toBe(
      "2026-08-04T06:00:00Z",
    );
  });

  it("returns null when no stamp is present", () => {
    expect(parseActiveTill("Tornado Watch 501")).toBeNull();
  });
});

describe("parseWatchKml (legacy inline format)", () => {
  it("still parses inline Placemark polygons", () => {
    const features = parseWatchKml(INLINE_KML);
    expect(features).toHaveLength(1);
    expect(features[0].properties.event).toBe("Tornado Watch");
    expect(features[0].properties.wwnum).toBe(501);
  });

  it("returns zero features for the NetworkLink-only index (the 2026-08 regression)", () => {
    expect(parseWatchKml(NETWORKLINK_KML)).toHaveLength(0);
  });
});

describe("parseWatchNetworkLinks", () => {
  it("extracts type, number, expiry and SAW href per active watch", () => {
    const links = parseWatchNetworkLinks(NETWORKLINK_KML);
    expect(links).toHaveLength(2); // the outlook link is skipped
    expect(links[0]).toEqual({
      event: "Severe Thunderstorm Watch",
      wwnum: 537,
      expires: "2026-08-04T06:00:00Z",
      url: "https://www.spc.noaa.gov/products/watch/ww0537.html",
      href: "https://www.spc.noaa.gov/products/watch/WW0537_SAW.kmz",
    });
    expect(links[1].event).toBe("Tornado Watch");
    expect(links[1].expires).toBe("2026-08-04T12:00:00Z");
  });

  it("tolerates missing expiry/href (hides, never invents)", () => {
    const kml = `<kml><Document><NetworkLink><name>Tornado Watch 12</name></NetworkLink></Document></kml>`;
    const links = parseWatchNetworkLinks(kml);
    expect(links).toHaveLength(1);
    expect(links[0].expires).toBeNull();
    expect(links[0].href).toBeNull();
  });

  it("returns an empty list for an index with no active watches", () => {
    expect(parseWatchNetworkLinks(INLINE_KML)).toHaveLength(0);
  });
});
