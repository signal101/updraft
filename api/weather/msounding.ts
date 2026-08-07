import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { z } from "zod";
import type {
  ModelSoundingLevel,
  ModelSoundingOk,
  ModelSoundingResponse,
} from "../../contracts/msounding";
import { MSND_BOUNDS, MSND_MODELS, MSND_MODEL_IDS, dewpointFromRhC, kToC, msToKt, msndInBounds, msndValidFh, paToHpa } from "../../src/lib/msounding";
import { MODEL_IDS, RUN_TOKEN_RE, toWmsTime } from "../../src/lib/models";
import type { ModelId } from "../../src/lib/models";
import { listRuns, resolveRun, runTokenFromFile, wmsBaseUrl } from "./models";
import { USER_AGENT } from "./upstream";

// Model point-sounding connector (v11 Wave 1D) — extracts a skew-T /
// hodograph profile from gridded NCEP model data through the SAME UCAR
// THREDDS ncWMS2 proxy chain as the MODELS-mode map frames (models.ts owns
// run resolution; this module reuses it).
//
// Verified live 2026-08-04 (HRRR/RAP/GFS/NAM):
//   - GetVerticalProfile works with the WMS 1.3.0 GetFeatureInfo-style
//     parameter set (BBOX/WIDTH/HEIGHT/I/J — POINT alone is rejected) and
//     INFO_FORMAT=text/csv (the `format` param is ignored). A 1×1-pixel
//     image centered on the point samples the nearest grid cell to the
//     requested coordinate (verified: request −97.45,35.20 → grid −97.45,
//     35.20). ELEVATION must be an ascending min/max RANGE in Pa
//     (e.g. 10000/100000); the combined u:v `-group` layer returns both
//     wind components in one CSV.
//   - GetVerticalProfile 500s on layers with no vertical dimension (MSLP /
//     surface pressure) → those two come from GetTimeseries (single TIME).
//   - Units upstream: T/Td K, height gpm, wind m/s, RH %, pressure Pa —
//     all converted here to the contract units (hPa, gpm, °C, kt).
//   - Junk tolerance is required: HRRR's height profile omits the 925 hPa
//     level while temperature carries it, and levels below the terrain
//     arrive with null/NaN values.
//
// Caching: 10-min TTL per model|run|point + a 6-h last-good fallback with
// the stale flag. 15 s timeout per upstream call, nine calls fanned out in
// parallel. Nothing in this module throws — every failure surfaces as
// { ok: false, reason }.

const CACHE_TTL_MS = 10 * 60 * 1000;
const LAST_GOOD_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;

/** Half-width (deg) of the 1×1-pixel sampling bbox around the point. */
const SAMPLE_DELTA = 0.2;

// --------------------------------------------------------------- CSV parsing

export interface VerticalProfileCsv {
  /** Sampled grid point from the `# Latitude:` / `# Longitude:` comments. */
  lat: number | null;
  lon: number | null;
  /** Column headers (first non-comment line). */
  header: string[];
  /** Data rows: elevation (Pa) + one value per data column (null = junk). */
  rows: Array<{ zPa: number; values: Array<number | null> }>;
}

function parseNumberCell(v: string | undefined): number | null {
  if (v == null) return null;
  const t = v.trim();
  if (t === "" || /^null$/i.test(t) || /^nan$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * ncWMS2 GetVerticalProfile CSV → rows keyed by elevation (Pa). Tolerates
 * comment lines, the header row, blank lines, missing levels, and junk
 * cells (null/NaN/empty → null). A ServiceException XML body (or anything
 * without numeric rows) simply yields zero rows — the caller treats an
 * empty result for a required field as a failure.
 */
export function parseVerticalProfileCsv(body: string): VerticalProfileCsv {
  let lat: number | null = null;
  let lon: number | null = null;
  let header: string[] = [];
  const rows: Array<{ zPa: number; values: Array<number | null> }> = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (line.startsWith("#")) {
      const m = /^#\s*Latitude:\s*(-?[\d.]+)/.exec(line);
      if (m) lat = Number(m[1]);
      const n = /^#\s*Longitude:\s*(-?[\d.]+)/.exec(line);
      if (n) lon = Number(n[1]);
      continue;
    }
    if (header.length === 0) {
      header = line.split(",").map((s) => s.trim());
      continue;
    }
    const cells = line.split(",");
    const zPa = parseNumberCell(cells[0]);
    if (zPa == null) continue; // junk row (non-numeric elevation)
    rows.push({ zPa, values: cells.slice(1).map((c) => parseNumberCell(c)) });
  }
  return { lat, lon, header, rows };
}

/**
 * ncWMS2 GetTimeseries CSV (single time) → one scalar value. Null when the
 * body carries no numeric data row (ServiceException, empty series, junk).
 */
export function parseTimeseriesCsv(body: string): { lat: number | null; lon: number | null; value: number | null } {
  let lat: number | null = null;
  let lon: number | null = null;
  let headerSeen = false;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (line.startsWith("#")) {
      const m = /^#\s*Latitude:\s*(-?[\d.]+)/.exec(line);
      if (m) lat = Number(m[1]);
      const n = /^#\s*Longitude:\s*(-?[\d.]+)/.exec(line);
      if (n) lon = Number(n[1]);
      continue;
    }
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    const cells = line.split(",");
    const value = parseNumberCell(cells[1]);
    if (value == null) continue;
    return { lat, lon, value };
  }
  return { lat, lon, value: null };
}

/** Column index of the first header cell containing `needle` (case-insens). */
export function csvColumn(header: string[], needle: string): number | null {
  const i = header.findIndex((h) => h.toLowerCase().includes(needle.toLowerCase()));
  // Columns after the leading "Z"/"Time" header map to values[i - 1].
  return i > 0 ? i - 1 : null;
}

// --------------------------------------------------------------- URL builders

/** Verified GetVerticalProfile URL: WMS 1.3.0 feature-info-style params,
 * 1×1 pixel centered on the point (samples the nearest grid cell),
 * INFO_FORMAT=text/csv. `elevation` is an ascending "minPa/maxPa" range for
 * isobaric fields, "2/2" / "10/10" for the AGL supplements, omitted never
 * (single-level layers 500 upstream — those go through GetTimeseries). */
export function verticalProfileUrl(
  wmsBase: string,
  layer: string,
  lon: number,
  lat: number,
  timeIso: string,
  elevation: string,
): string {
  const p = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetVerticalProfile",
    layers: layer,
    query_layers: layer,
    crs: "CRS:84",
    bbox: `${lon - SAMPLE_DELTA},${lat - SAMPLE_DELTA},${lon + SAMPLE_DELTA},${lat + SAMPLE_DELTA}`,
    width: "1",
    height: "1",
    i: "0",
    j: "0",
    elevation,
    time: timeIso,
    info_format: "text/csv",
  });
  return `${wmsBase}?${p.toString()}`;
}

/** Verified GetTimeseries URL for the no-vertical-dimension supplements
 * (MSLP, surface pressure) at a single valid time. */
export function timeseriesUrl(wmsBase: string, layer: string, lon: number, lat: number, timeIso: string): string {
  const p = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetTimeseries",
    layers: layer,
    query_layers: layer,
    crs: "CRS:84",
    bbox: `${lon - SAMPLE_DELTA},${lat - SAMPLE_DELTA},${lon + SAMPLE_DELTA},${lat + SAMPLE_DELTA}`,
    width: "1",
    height: "1",
    i: "0",
    j: "0",
    time: timeIso,
    info_format: "text/csv",
  });
  return `${wmsBase}?${p.toString()}`;
}

// ------------------------------------------------------------------- fetching

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/csv,text/plain,*/*" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ncWMS HTTP ${res.status}`);
  const body = await res.text();
  if (body.includes("ServiceException")) throw new Error("ncWMS ServiceException");
  return body;
}

/** Fetch + parse a vertical profile; throws on transport/exception bodies. */
async function fetchProfile(wmsBase: string, layer: string, lon: number, lat: number, timeIso: string, elevation: string) {
  const body = await fetchText(verticalProfileUrl(wmsBase, layer, lon, lat, timeIso, elevation));
  return parseVerticalProfileCsv(body);
}

/** Fetch + parse a single-time timeseries; null value on failure is NOT an
 * error here — supplements degrade to nulls instead of failing the panel. */
async function fetchSupplementTimeseries(wmsBase: string, layer: string, lon: number, lat: number, timeIso: string) {
  const body = await fetchText(timeseriesUrl(wmsBase, layer, lon, lat, timeIso));
  return parseTimeseriesCsv(body).value;
}

// -------------------------------------------------------------------- caching

interface CacheEntry {
  res: ModelSoundingOk;
  at: number;
}

const cache = new Map<string, CacheEntry>();
const lastGood = new Map<string, CacheEntry>();

function cacheKey(model: ModelId, runFile: string, lat: number, lon: number, fh: number): string {
  return `${model}|${runFile}|${lat.toFixed(2)}|${lon.toFixed(2)}|f${fh}`;
}

function lastGoodKey(model: ModelId, lat: number, lon: number, fh: number): string {
  return `${model}|${lat.toFixed(2)}|${lon.toFixed(2)}|f${fh}`;
}

/** Test hook: clear both cache tiers. */
export function resetMsoundingCacheForTests(): void {
  cache.clear();
  lastGood.clear();
}

// ------------------------------------------------------------------- assembly

interface RunInfo {
  file: string;
  runAtMs: number;
  runAt: string;
  stale: boolean;
}

async function resolveRunInfo(model: ModelId, runToken?: string): Promise<RunInfo | { ok: false; reason: string }> {
  if (runToken) {
    const runs = await listRuns(model);
    const found = runs.ok ? runs.runs.find((r) => r.token === runToken) : undefined;
    if (found) {
      return { file: found.file, runAtMs: found.runAtMs, runAt: found.runAt, stale: runs.ok ? runs.stale : false };
    }
    // Requested run is gone — fall back to the latest run, flagged stale.
  }
  const res = await resolveRun(model);
  if (!res.ok) return { ok: false, reason: res.reason };
  return { file: res.run.file, runAtMs: res.run.runAtMs, runAt: res.run.runAt, stale: runToken ? true : res.stale };
}

/** First numeric value at elevation zPa in a profile, or null. */
function valueAt(csv: VerticalProfileCsv, col: number, zPa: number): number | null {
  const row = csv.rows.find((r) => r.zPa === zPa);
  return row ? (row.values[col] ?? null) : null;
}

/**
 * Model point sounding at (lat, lon) for the latest (or pinned) run and
 * forecast hour `fh` (v12 Wave 3C: TIME = run + fh hours, validated against
 * the registry's GetCapabilities-verified forecast-hour list). Validates
 * the model allow-list and CONUS-ish bounds, resolves the run, fans out the
 * nine field requests in parallel, and merges the CSVs into the unified
 * contract shape. Never throws.
 */
export async function getModelSounding(
  model: ModelId,
  lat: number,
  lon: number,
  runToken?: string,
  fh = 0,
  nowMs = Date.now(),
): Promise<ModelSoundingResponse> {
  if (!(MODEL_IDS as readonly string[]).includes(model)) return { ok: false, reason: `unknown model: ${model}` };
  // AIGEFS is a valid model id but a statistics-only feed — no point
  // soundings (registry: MSND_MODELS.aigefs).
  if (!MSND_MODEL_IDS.includes(model)) return { ok: false, reason: `${model} does not serve point soundings` };
  if (!msndInBounds(lat, lon)) {
    return {
      ok: false,
      reason: `point outside coverage (${MSND_BOUNDS.latMin}–${MSND_BOUNDS.latMax}°N, ${Math.abs(MSND_BOUNDS.lonMin)}–${Math.abs(MSND_BOUNDS.lonMax)}°W)`,
    };
  }
  const spec = MSND_MODELS[model];
  if (!msndValidFh(model, fh)) {
    return { ok: false, reason: `${model} does not serve forecast hour f${fh} (coverage: f${spec.forecastHours[0]}–f${spec.forecastHours[spec.forecastHours.length - 1]})` };
  }

  const key = lastGoodKey(model, lat, lon, fh);
  const run = await resolveRunInfo(model, runToken);
  if (!("file" in run)) {
    const good = lastGood.get(key);
    if (good && nowMs - good.at < LAST_GOOD_MS) return { ...good.res, stale: true };
    return { ok: false, reason: run.reason };
  }

  const ck = cacheKey(model, run.file, lat, lon, fh);
  const hit = cache.get(ck);
  if (hit && nowMs - hit.at < CACHE_TTL_MS) return hit.res;

  try {
    const wmsBase = wmsBaseUrl(model, run.file);
    // Profile valid time = run init + fh hours (f00 = analysis).
    const timeIso = toWmsTime(new Date(run.runAtMs + fh * 3_600_000));
    const L = spec.layers;
    const moistLayer = L.dew ?? L.rh;
    const sfcMoistLayer = L.td2m ?? L.rh2m;
    if (!moistLayer) return { ok: false, reason: `${model} serves no isobaric moisture field` };

    // Nine requests, all parallel: 4 isobaric profiles (required) + 5
    // surface supplements (best-effort).
    const [tCsv, hgtCsv, moistCsv, uvCsv, t2mCsv, sfcMoistCsv, uv10Csv, mslpPa, psfcPa] = await Promise.all([
      fetchProfile(wmsBase, L.t, lon, lat, timeIso, spec.elevationRange),
      fetchProfile(wmsBase, L.hgt, lon, lat, timeIso, spec.elevationRange),
      fetchProfile(wmsBase, moistLayer, lon, lat, timeIso, spec.elevationRange),
      fetchProfile(wmsBase, L.uv, lon, lat, timeIso, spec.elevationRange),
      fetchProfile(wmsBase, L.t2m, lon, lat, timeIso, "2/2").catch(() => null),
      sfcMoistLayer ? fetchProfile(wmsBase, sfcMoistLayer, lon, lat, timeIso, "2/2").catch(() => null) : Promise.resolve(null),
      fetchProfile(wmsBase, L.uv10, lon, lat, timeIso, "10/10").catch(() => null),
      fetchSupplementTimeseries(wmsBase, L.mslp, lon, lat, timeIso).catch(() => null),
      fetchSupplementTimeseries(wmsBase, L.psfc, lon, lat, timeIso).catch(() => null),
    ]);

    if (tCsv.rows.length === 0) throw new Error("empty temperature profile (point may be outside the model grid)");
    const uCol = csvColumn(uvCsv.header, "u-component");
    const vCol = csvColumn(uvCsv.header, "v-component");
    if (uCol == null || vCol == null) throw new Error("wind profile missing u/v columns");

    // Merge by elevation (Pa). Temperature defines the level set; every
    // other field is a lookup that tolerates missing levels (HRRR height
    // omits 925 hPa) and junk cells.
    const levels: ModelSoundingLevel[] = [];
    for (const row of tCsv.rows) {
      const tK = valueAt(tCsv, 0, row.zPa);
      const hgtGpm = valueAt(hgtCsv, 0, row.zPa);
      const uMs = valueAt(uvCsv, uCol, row.zPa);
      const vMs = valueAt(uvCsv, vCol, row.zPa);
      const moist = valueAt(moistCsv, 0, row.zPa);
      const tC = tK == null ? null : kToC(tK);
      let tdC: number | null = null;
      if (moist != null && tC != null) {
        tdC = L.dew ? kToC(moist) : dewpointFromRhC(tC, moist);
      } else if (moist != null && L.dew) {
        tdC = kToC(moist);
      }
      levels.push({
        p: paToHpa(row.zPa),
        h: hgtGpm,
        t: tC,
        td: tdC,
        u: uMs == null ? null : msToKt(uMs),
        v: vMs == null ? null : msToKt(vMs),
      });
    }
    levels.sort((a, b) => b.p - a.p);
    const levelsCount = levels.filter((l) => l.t != null).length;
    if (levelsCount < 3) throw new Error(`only ${levelsCount} usable levels (point may be outside the model grid)`);

    // Surface supplements (best-effort — nulls, never a failure).
    const t2mK = t2mCsv?.rows[0]?.values[0] ?? null;
    const sfcMoist = sfcMoistCsv?.rows[0]?.values[0] ?? null;
    const t2mC = t2mK == null ? null : kToC(t2mK);
    let td2mC: number | null = null;
    if (sfcMoist != null) {
      td2mC = L.td2m ? kToC(sfcMoist) : t2mC != null ? dewpointFromRhC(t2mC, sfcMoist) : null;
    }
    const u10Col = uv10Csv ? csvColumn(uv10Csv.header, "u-component") : null;
    const v10Col = uv10Csv ? csvColumn(uv10Csv.header, "v-component") : null;
    const u10Ms = uv10Csv && u10Col != null ? (uv10Csv.rows[0]?.values[u10Col] ?? null) : null;
    const v10Ms = uv10Csv && v10Col != null ? (uv10Csv.rows[0]?.values[v10Col] ?? null) : null;

    const res: ModelSoundingOk = {
      ok: true,
      model,
      run: runTokenFromFile(run.file) ?? run.file,
      runAt: run.runAt,
      fh,
      validAt: timeIso,
      lat,
      lon,
      gridLat: tCsv.lat,
      gridLon: tCsv.lon,
      levels,
      surface: {
        t2m: t2mC,
        td2m: td2mC,
        u10: u10Ms == null ? null : msToKt(u10Ms),
        v10: v10Ms == null ? null : msToKt(v10Ms),
        mslp: mslpPa == null ? null : paToHpa(mslpPa),
        psfc: psfcPa == null ? null : paToHpa(psfcPa),
      },
      levelsCount,
      coarse: spec.coarse,
      stale: run.stale,
      fetchedAt: new Date(nowMs).toISOString(),
    };
    cache.set(ck, { res, at: nowMs });
    lastGood.set(key, { res, at: nowMs });
    return res;
  } catch (err) {
    const good = lastGood.get(key);
    if (good && nowMs - good.at < LAST_GOOD_MS) return { ...good.res, stale: true };
    return { ok: false, reason: err instanceof Error ? err.message : "model sounding unavailable" };
  }
}

// ------------------------------------------------------------------- routes

const soundingInput = z.object({
  model: z.enum(MODEL_IDS),
  lat: z.number().min(MSND_BOUNDS.latMin).max(MSND_BOUNDS.latMax),
  lon: z.number().min(MSND_BOUNDS.lonMin).max(MSND_BOUNDS.lonMax),
  run: z.string().regex(RUN_TOKEN_RE).optional(),
  /** Forecast hour (v12 Wave 3C); validated against the model's registry
   * forecast-hour list inside getModelSounding. */
  fh: z.number().int().min(0).max(384).optional(),
});

export { soundingInput as msoundingInput };

/**
 * Plain GET JSON route — GET /api/models/sounding?model=&lat=&lon=&run?
 * (run optional → latest). Register BEFORE the `/api/*` 404 catch-all in
 * api/boot.ts.
 */
export function registerMsoundingRoutes(app: Hono<{ Bindings: HttpBindings }>) {
  app.get("/api/models/sounding", async (c) => {
    const latQ = Number(c.req.query("lat"));
    const lonQ = Number(c.req.query("lon"));
    const fhQ = c.req.query("fh");
    const parsed = soundingInput.safeParse({
      model: c.req.query("model"),
      lat: Number.isFinite(latQ) ? latQ : undefined,
      lon: Number.isFinite(lonQ) ? lonQ : undefined,
      run: c.req.query("run") ?? undefined,
      fh: fhQ != null && Number.isFinite(Number(fhQ)) ? Number(fhQ) : undefined,
    });
    if (!parsed.success) {
      return c.json({ ok: false, reason: "bad model/lat/lon/run/fh (CONUS bounds 24–50°N, 125–66°W)" }, 400);
    }
    const res = await getModelSounding(parsed.data.model, parsed.data.lat, parsed.data.lon, parsed.data.run, parsed.data.fh ?? 0);
    if (!res.ok) return c.json(res, 502);
    return c.json(res, 200, { "cache-control": "public, max-age=300" });
  });
}
