import { describe, expect, it } from "vitest";
import { csvColumn, parseTimeseriesCsv, parseVerticalProfileCsv, timeseriesUrl, verticalProfileUrl } from "./msounding";

// Real-shape fixtures modeled on the live ncWMS2 responses captured
// 2026-08-04 (HRRR_CONUS_2p5km_20260803_2300.grib2, point −97.45, 35.20).

const T_CSV = `# Latitude: 35.2
# Longitude: -97.45
Z,Temperature @ Isobaric surface (K)
50000.0,270.77924
70000.0,285.82434
85000.0,297.0679
92500.0,303.99292
100000.0,309.85712
`;

// HRRR's real height profile: the 925 hPa level is MISSING while the
// temperature profile carries it — the merge must tolerate that.
const HGT_CSV_MISSING_LEVEL = `# Latitude: 35.2
# Longitude: -97.45
Z,Geopotential height @ Isobaric surface (gpm)
50000.0,5916.4067
70000.0,3174.9446
85000.0,1517.7281
100000.0,70.79642
`;

const UV_GROUP_CSV = `# Latitude: 35.2
# Longitude: -97.45
Z,Magnitude of  of wind @ Isobaric surface (m/s),Direction of  of wind @ Isobaric surface (degrees),u-component of wind @ Isobaric surface (m/s),v-component of wind @ Isobaric surface (m/s)
50000.0,5.728024808909063,147.73575394051258,2.534831,-5.1366234
100000.0,5.633556571877255,-39.201512241847134,-3.0400324,4.7429066
`;

const JUNK_CSV = `# Latitude: 35.2
# Longitude: -97.45
Z,Temperature @ Isobaric surface (K)
50000.0,270.77924

not-a-number,junk
70000.0,null
85000.0,NaN
92500.0,
100000.0,309.85712
`;

const EXCEPTION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ServiceExceptionReport version="1.3.0"><ServiceException>Must provide a value for parameter BBOX</ServiceException></ServiceExceptionReport>`;

const TS_CSV = `# Latitude: 35.2
# Longitude: -97.45
Time (UTC),MSLP (MAPS System Reduction) @ Mean sea level (Pa)
2026-08-03T23:00:00.000Z,100673.49
`;

describe("parseVerticalProfileCsv", () => {
  it("parses the sampled grid point, header, and numeric rows", () => {
    const csv = parseVerticalProfileCsv(T_CSV);
    expect(csv.lat).toBe(35.2);
    expect(csv.lon).toBe(-97.45);
    expect(csv.header[0]).toBe("Z");
    expect(csv.rows).toHaveLength(5);
    expect(csv.rows[0]).toEqual({ zPa: 50000, values: [270.77924] });
  });

  it("keeps the real level set when another field omits a level (merge tolerance)", () => {
    const t = parseVerticalProfileCsv(T_CSV);
    const h = parseVerticalProfileCsv(HGT_CSV_MISSING_LEVEL);
    const hLevels = new Set(h.rows.map((r) => r.zPa));
    // Temperature carries 92500; height does not — a lookup for 92500 in
    // the height profile must simply miss (null at the merge layer).
    expect(t.rows.map((r) => r.zPa)).toContain(92500);
    expect(hLevels.has(92500)).toBe(false);
    expect(h.rows).toHaveLength(4);
  });

  it("tolerates junk: blank lines, non-numeric rows, null/NaN/empty cells", () => {
    const csv = parseVerticalProfileCsv(JUNK_CSV);
    // Non-numeric elevation row dropped; the rest survive.
    expect(csv.rows.map((r) => r.zPa)).toEqual([50000, 70000, 85000, 92500, 100000]);
    // null / NaN / empty cells → null, never NaN leaking downstream.
    expect(csv.rows[1].values[0]).toBeNull();
    expect(csv.rows[2].values[0]).toBeNull();
    expect(csv.rows[3].values[0]).toBeNull();
    for (const row of csv.rows) {
      for (const v of row.values) expect(v === null || Number.isFinite(v)).toBe(true);
    }
  });

  it("yields zero rows for a ServiceException XML body (caller fails the field)", () => {
    const csv = parseVerticalProfileCsv(EXCEPTION_XML);
    expect(csv.rows).toHaveLength(0);
  });

  it("finds u/v columns in the combined group CSV header", () => {
    const csv = parseVerticalProfileCsv(UV_GROUP_CSV);
    const uCol = csvColumn(csv.header, "u-component");
    const vCol = csvColumn(csv.header, "v-component");
    expect(uCol).toBe(2);
    expect(vCol).toBe(3);
    expect(csv.rows[0].values[uCol as number]).toBeCloseTo(2.534831, 5);
    expect(csv.rows[1].values[vCol as number]).toBeCloseTo(4.7429066, 5);
    // A needle that is not present → null, never index 0 (the Z column).
    expect(csvColumn(csv.header, "temperature")).toBeNull();
  });
});

describe("parseTimeseriesCsv", () => {
  it("extracts the scalar value and grid point", () => {
    const ts = parseTimeseriesCsv(TS_CSV);
    expect(ts.lat).toBe(35.2);
    expect(ts.value).toBeCloseTo(100673.49, 2);
  });

  it("returns null value on junk / exception bodies", () => {
    expect(parseTimeseriesCsv(EXCEPTION_XML).value).toBeNull();
    expect(parseTimeseriesCsv("# Latitude: 35.2\nTime (UTC),X\n").value).toBeNull();
  });
});

describe("URL builders", () => {
  it("GetVerticalProfile URL carries the verified 1.3.0 parameter set", () => {
    const url = verticalProfileUrl("https://x/wms", "Temperature_isobaric", -97.45, 35.2, "2026-08-03T23:00:00.000Z", "10000/100000");
    expect(url).toContain("request=GetVerticalProfile");
    expect(url).toContain("info_format=text%2Fcsv");
    expect(url).toContain("elevation=10000%2F100000");
    expect(url).toContain("bbox=-97.65%2C35%2C-97.25%2C35.4");
    expect(url).toContain("width=1");
    expect(url).toContain("height=1");
    expect(url).toContain("query_layers=Temperature_isobaric");
  });

  it("GetTimeseries URL carries a single TIME and no elevation", () => {
    const url = timeseriesUrl("https://x/wms", "Pressure_surface", -97.45, 35.2, "2026-08-03T23:00:00.000Z");
    expect(url).toContain("request=GetTimeseries");
    expect(url).toContain("time=2026-08-03T23%3A00%3A00.000Z");
    expect(url).not.toContain("elevation");
  });
});
