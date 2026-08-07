import { FIELDS, MODELS, RUN_TOKEN_RE, fieldRange, frameTimes, layerName, modelServesField, toWmsTime, wmsStyle } from "../../src/lib/models";
import type { FieldId, ModelId } from "../../src/lib/models";
import { USER_AGENT } from "./upstream";

// UCAR THREDDS ncWMS connector for numerical-model previews (HRRR/GFS/NAM).
// Verified live 2026-08-03/04:
//   - latest.xml per group/res lists the newest GRIB run file
//     (regex name="([^"]+\.grib2)").
//   - GetMap EPSG:3857 over the CONUS bbox renders Mercator-native, so the
//     MapLibre image-source corner mapping ([[-125,50],[-66,50],[-66,24],
//     [-125,24]]) is exact.
//   - Latency ~2–5 s warm; first hit on a fresh run can take 15–40 s (cold
//     GRIB read) → 45 s timeout + 1 retry + inflight de-dup.
// Caching: run resolution 10 min TTL with a 24 h last-good fallback; PNG
// bytes in a 120-entry LRU. Nothing in this module throws — every failure
// surfaces as { ok: false, reason }.

export const TDS_BASE = "https://thredds.ucar.edu/thredds";
const RUN_TTL_MS = 10 * 60 * 1000;
const RUN_LAST_GOOD_MS = 24 * 60 * 60 * 1000;
const RUN_FETCH_TIMEOUT_MS = 15_000;
const FRAME_FETCH_TIMEOUT_MS = 45_000;
const MAX_RETRIES = 1;
const PNG_CACHE_MAX = 120;

/** CONUS bbox in EPSG:3857 (west,south,east,north) — verified live. */
export const CONUS_BBOX_3857 = "-13891545.4,2733050.4,-7347086.4,6446275.4";
const GETMAP_W = 760;
const GETMAP_H = 400;

export interface ModelRun {
  /** Run GRIB file name, e.g. HRRR_CONUS_2p5km_20260803_1400.grib2. */
  file: string;
  /** Run init time (parsed from the file name). */
  runAtMs: number;
  /** ISO init time. */
  runAt: string;
}

export type RunResult = { ok: true; run: ModelRun; stale: boolean } | { ok: false; reason: string };

export interface ModelRunInfo {
  /** Run token, e.g. "20260803_1500" (from the GRIB file name). */
  token: string;
  /** Run GRIB file name, e.g. HRRR_CONUS_2p5km_20260803_1500.grib2. */
  file: string;
  /** Run init time (parsed from the token). */
  runAtMs: number;
  /** ISO init time. */
  runAt: string;
}

export type RunsResult = { ok: true; runs: ModelRunInfo[]; stale: boolean } | { ok: false; reason: string };

export type FramesResult =
  | { ok: true; run: string; runToken: string; runAt: string; times: string[]; stale: boolean }
  | { ok: false; reason: string };

export type PngResult = { ok: true; body: ArrayBuffer; contentType: string } | { ok: false; reason: string };

// ------------------------------------------------------------ run resolution

interface RunCacheEntry {
  run: ModelRun;
  fetchedAtMs: number;
}

const runCache = new Map<ModelId, RunCacheEntry>();
const runLastGood = new Map<ModelId, RunCacheEntry>();

/** latest.xml catalog URL for a model. */
export function latestCatalogUrl(model: ModelId): string {
  const spec = MODELS[model];
  return `${TDS_BASE}/catalog/grib/NCEP/${spec.group}/${spec.res}/latest.xml`;
}

/** Full catalog.xml URL for a model (lists the recent runs as datasets). */
export function runsCatalogUrl(model: ModelId): string {
  const spec = MODELS[model];
  return `${TDS_BASE}/catalog/grib/NCEP/${spec.group}/${spec.res}/catalog.xml`;
}

/** WMS base URL for a resolved run file. */
export function wmsBaseUrl(model: ModelId, runFile: string): string {
  const spec = MODELS[model];
  return `${TDS_BASE}/wms/grib/NCEP/${spec.group}/${spec.res}/${runFile}`;
}

/** Parse "…_20260803_1400.grib2" → Date.UTC(2026,7,3,14). Null when absent. */
export function parseRunTimestamp(file: string): number | null {
  const m = /(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})/.exec(file);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isFinite(ms) ? ms : null;
}

/** Extract the newest .grib2 dataset name from a latest.xml catalog body. */
export function parseLatestRunFile(xml: string): string | null {
  const matches = [...xml.matchAll(/name="([^"]+\.grib2)"/g)].map((m) => m[1]);
  return matches.length > 0 ? matches[0] : null;
}

/** Extract the run token "20260803_1500" from a GRIB file name. */
export function runTokenFromFile(file: string): string | null {
  const m = /(\d{8}_\d{4})/.exec(file);
  return m ? m[1] : null;
}

/** Recent runs from a catalog.xml body: deduped by token, newest-first,
 * capped (HRRR is hourly, GFS/NAM 4×/day — 12 covers ≥2 days of GFS/NAM). */
export function parseRunsXml(xml: string, cap = 12): ModelRunInfo[] {
  const files = [...xml.matchAll(/name="([^"]+\.grib2)"/g)].map((m) => m[1]);
  const seen = new Set<string>();
  const runs: ModelRunInfo[] = [];
  for (const file of files) {
    const token = runTokenFromFile(file);
    const runAtMs = token ? parseRunTimestamp(file) : null;
    if (!token || runAtMs == null || seen.has(token)) continue;
    seen.add(token);
    runs.push({ token, file, runAtMs, runAt: new Date(runAtMs).toISOString() });
  }
  runs.sort((a, b) => b.runAtMs - a.runAtMs);
  return runs.slice(0, cap);
}

// ------------------------------------------------------------ runs listing

interface RunsCacheEntry {
  runs: ModelRunInfo[];
  fetchedAtMs: number;
}

const runsCache = new Map<ModelId, RunsCacheEntry>();
const runsLastGood = new Map<ModelId, RunsCacheEntry>();

async function fetchRuns(model: ModelId): Promise<ModelRunInfo[]> {
  const res = await fetch(runsCatalogUrl(model), {
    headers: { "User-Agent": USER_AGENT, Accept: "application/xml,text/xml,text/html" },
    signal: AbortSignal.timeout(RUN_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`catalog.xml HTTP ${res.status}`);
  const xml = await res.text();
  const runs = parseRunsXml(xml);
  if (runs.length === 0) throw new Error("no .grib2 datasets in catalog.xml");
  return runs;
}

/**
 * Recent runs for a model (newest-first, ≤12). 10-min cache; on fetch
 * failure falls back to the last-good list (up to 24 h old) marked stale.
 * Never throws.
 */
export async function listRuns(model: ModelId, nowMs = Date.now()): Promise<RunsResult> {
  const hit = runsCache.get(model);
  if (hit && nowMs - hit.fetchedAtMs < RUN_TTL_MS) {
    return { ok: true, runs: hit.runs, stale: false };
  }
  try {
    const runs = await fetchRuns(model);
    const entry: RunsCacheEntry = { runs, fetchedAtMs: nowMs };
    runsCache.set(model, entry);
    runsLastGood.set(model, entry);
    return { ok: true, runs, stale: false };
  } catch (err) {
    const good = runsLastGood.get(model);
    if (good && nowMs - good.fetchedAtMs < RUN_LAST_GOOD_MS) {
      return { ok: true, runs: good.runs, stale: true };
    }
    return { ok: false, reason: err instanceof Error ? err.message : "runs listing failed" };
  }
}

/** Resolve a requested run token to a GRIB file via the runs list. Null when
 * the token is unknown/gone (caller falls back to the latest run). */
async function resolveRunFileForToken(model: ModelId, token: string): Promise<string | null> {
  if (!RUN_TOKEN_RE.test(token)) return null;
  const res = await listRuns(model);
  if (!res.ok) return null;
  return res.runs.find((r) => r.token === token)?.file ?? null;
}

async function fetchLatestRun(model: ModelId): Promise<ModelRun | null> {
  const res = await fetch(latestCatalogUrl(model), {
    headers: { "User-Agent": USER_AGENT, Accept: "application/xml,text/xml,text/html" },
    signal: AbortSignal.timeout(RUN_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`latest.xml HTTP ${res.status}`);
  const xml = await res.text();
  const file = parseLatestRunFile(xml);
  if (!file) return null;
  const runAtMs = parseRunTimestamp(file) ?? Date.now();
  return { file, runAtMs, runAt: new Date(runAtMs).toISOString() };
}

/**
 * Latest run for a model. Serves the 10-min cache when hot; on fetch failure
 * falls back to the last-good run (up to 24 h old) marked stale. Never throws.
 */
export async function resolveRun(model: ModelId, nowMs = Date.now()): Promise<RunResult> {
  const hit = runCache.get(model);
  if (hit && nowMs - hit.fetchedAtMs < RUN_TTL_MS) {
    return { ok: true, run: hit.run, stale: false };
  }
  try {
    const run = await fetchLatestRun(model);
    if (!run) throw new Error("no .grib2 dataset in latest.xml");
    const entry: RunCacheEntry = { run, fetchedAtMs: nowMs };
    runCache.set(model, entry);
    runLastGood.set(model, entry);
    return { ok: true, run, stale: false };
  } catch (err) {
    const good = runLastGood.get(model);
    if (good && nowMs - good.fetchedAtMs < RUN_LAST_GOOD_MS) {
      return { ok: true, run: good.run, stale: true };
    }
    return { ok: false, reason: err instanceof Error ? err.message : "run resolution failed" };
  }
}

/**
 * Frame valid times for a model run. `runToken` pins a specific run
 * (validated against the live runs list); when absent the latest run is
 * used, and when the requested run is gone the latest run is served with
 * the stale flag set. Never throws.
 */
export async function getModelFrames(
  model: ModelId,
  field: FieldId,
  runToken?: string,
  nowMs = Date.now(),
): Promise<FramesResult> {
  // Registry-driven availability — an unserved combo (e.g. gfs:uhmax) is a
  // clean "not served" result, never a thrown layer lookup.
  if (!modelServesField(model, field)) {
    return { ok: false, reason: `${model} does not serve ${field}` };
  }
  let file: string;
  let runAtMs: number;
  let runAt: string;
  let stale: boolean;
  if (runToken) {
    const requested = await resolveRunFileForToken(model, runToken);
    if (requested) {
      const runs = await listRuns(model, nowMs);
      const info = runs.ok ? runs.runs.find((r) => r.token === runToken) : undefined;
      file = requested;
      runAtMs = info?.runAtMs ?? parseRunTimestamp(requested) ?? Date.now();
      runAt = new Date(runAtMs).toISOString();
      stale = runs.ok ? runs.stale : false;
    } else {
      // Requested run is gone (or the runs list failed) — fall back to the
      // latest run, flagged stale so the client can say so honestly.
      const res = await resolveRun(model, nowMs);
      if (!res.ok) return res;
      file = res.run.file;
      runAtMs = res.run.runAtMs;
      runAt = res.run.runAt;
      stale = true;
    }
  } else {
    const res = await resolveRun(model, nowMs);
    if (!res.ok) return res;
    file = res.run.file;
    runAtMs = res.run.runAtMs;
    runAt = res.run.runAt;
    stale = res.stale;
  }
  const times = frameTimes(model, runAtMs).map((d) => toWmsTime(d));
  const token = runTokenFromFile(file) ?? "";
  // Cold-run warming: the first GetMap on a fresh run can take 15–40 s
  // (cold GRIB read). Fire-and-forget frame 0 through the same LRU key path
  // so the client's first image request hits a warm cache. Never awaited.
  if (times.length > 0) {
    void proxyPng(`frame|${model}|${field}|${file}|${times[0]}`, getMapUrl(model, field, file, times[0])).catch(() => {});
  }
  return { ok: true, run: file, runToken: token, runAt, times, stale };
}

// ------------------------------------------------------------ WMS URL builders

/** Verified GetMap parameter set for one frame (PNG, transparent, EPSG:3857).
 * Palette via `styles=default-scalar/{palette}` — the `palette=` query param
 * is ignored by ncWMS2 (verified 2026-08-04). Multi-level severe fields
 * (ML/MU CAPE/CIN, SRH, max-UH) pass ELEVATION straight from the field spec
 * (verified live: 4500/12750 Pa CAPE-CIN, 500/1500 m SRH, 3500 m max-UH). */
export function getMapUrl(model: ModelId, field: FieldId, runFile: string, timeIso: string): string {
  const spec = FIELDS[field];
  const p = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: layerName(model, field),
    styles: wmsStyle(field),
    crs: "EPSG:3857",
    bbox: CONUS_BBOX_3857,
    width: String(GETMAP_W),
    height: String(GETMAP_H),
    format: "image/png",
    transparent: "true",
    time: timeIso,
    colorscalerange: `${fieldRange(model, field)[0]},${fieldRange(model, field)[1]}`,
  });
  if (spec.elevation != null) p.set("elevation", String(spec.elevation));
  if (spec.belowMinTransparent) p.set("belowmincolor", "transparent");
  if (spec.aboveMaxTransparent) p.set("abovemaxcolor", "transparent");
  return `${wmsBaseUrl(model, runFile)}?${p.toString()}`;
}

/** GetLegendGraphic URL (116×400 PNG, verified live). Carries the SAME
 * styles + colorscalerange (+belowmincolor where used) as GetMap so the
 * legend ramp matches the map exactly. */
export function getLegendUrl(model: ModelId, field: FieldId, runFile: string): string {
  const spec = FIELDS[field];
  const p = new URLSearchParams({
    service: "WMS",
    request: "GetLegendGraphic",
    layers: layerName(model, field),
    styles: wmsStyle(field),
    colorscalerange: `${fieldRange(model, field)[0]},${fieldRange(model, field)[1]}`,
  });
  if (spec.elevation != null) p.set("elevation", String(spec.elevation));
  if (spec.belowMinTransparent) p.set("belowmincolor", "transparent");
  if (spec.aboveMaxTransparent) p.set("abovemaxcolor", "transparent");
  return `${wmsBaseUrl(model, runFile)}?${p.toString()}`;
}

// --------------------------------------------------------------- PNG fetching

interface PngCacheEntry {
  body: ArrayBuffer;
  contentType: string;
  cachedAtMs: number;
}

const pngCache = new Map<string, PngCacheEntry>(); // LRU via delete+set
const inflight = new Map<string, Promise<PngResult>>();

function pngCacheGet(key: string): PngCacheEntry | undefined {
  const hit = pngCache.get(key);
  if (hit) {
    pngCache.delete(key);
    pngCache.set(key, hit); // refresh recency
  }
  return hit;
}

function pngCacheSet(key: string, entry: PngCacheEntry) {
  pngCache.delete(key);
  pngCache.set(key, entry);
  while (pngCache.size > PNG_CACHE_MAX) {
    const oldest = pngCache.keys().next().value;
    if (oldest === undefined) break;
    pngCache.delete(oldest);
  }
}

async function fetchPng(url: string): Promise<PngResult> {
  let lastReason = "fetch failed";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "image/png,image/*" },
        signal: AbortSignal.timeout(FRAME_FETCH_TIMEOUT_MS),
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        lastReason = `WMS HTTP ${res.status}`;
        continue;
      }
      if (!contentType.includes("image")) {
        // ncWMS returns a ServiceException XML body for bad layer/time params.
        lastReason = "WMS did not return an image";
        continue;
      }
      const body = await res.arrayBuffer();
      if (body.byteLength === 0) {
        lastReason = "WMS returned an empty image";
        continue;
      }
      return { ok: true, body, contentType };
    } catch (err) {
      lastReason = err instanceof Error ? err.message : "fetch failed";
    }
  }
  return { ok: false, reason: lastReason };
}

/**
 * Proxied PNG fetch with a 120-entry LRU and inflight de-dup (a playing loop
 * + legend + preload can otherwise fan out duplicate cold GRIB reads).
 * Never throws.
 */
export async function proxyPng(cacheKey: string, url: string): Promise<PngResult> {
  const hit = pngCacheGet(cacheKey);
  if (hit) return { ok: true, body: hit.body, contentType: hit.contentType };
  const pending = inflight.get(cacheKey);
  if (pending) return pending;
  const task = (async (): Promise<PngResult> => {
    const res = await fetchPng(url);
    if (res.ok) pngCacheSet(cacheKey, { body: res.body, contentType: res.contentType, cachedAtMs: Date.now() });
    return res;
  })();
  inflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflight.delete(cacheKey);
  }
}

/** Proxied model frame PNG for a model/field/time. `runToken` pins the
 * request to a specific run (validated against the live runs list); an
 * unknown/gone token falls back to the latest run. Never throws. */
export async function getModelFramePng(
  model: ModelId,
  field: FieldId,
  timeIso: string,
  runToken?: string,
): Promise<PngResult> {
  if (!modelServesField(model, field)) return { ok: false, reason: `${model} does not serve ${field}` };
  let file: string | null = runToken ? await resolveRunFileForToken(model, runToken) : null;
  if (!file) {
    const run = await resolveRun(model);
    if (!run.ok) return { ok: false, reason: run.reason };
    file = run.run.file;
  }
  return proxyPng(`frame|${model}|${field}|${file}|${timeIso}`, getMapUrl(model, field, file, timeIso));
}

/** Proxied legend PNG for a model/field. Never throws. */
export async function getModelLegendPng(model: ModelId, field: FieldId): Promise<PngResult> {
  if (!modelServesField(model, field)) return { ok: false, reason: `${model} does not serve ${field}` };
  const run = await resolveRun(model);
  if (!run.ok) return { ok: false, reason: run.reason };
  return proxyPng(`legend|${model}|${field}|${run.run.file}`, getLegendUrl(model, field, run.run.file));
}
