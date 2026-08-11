// NADOCAST connector (v14 Wave 7) — brianhempel/nadocast (MIT) cloud-
// calibrated CONUS severe probabilities. Upstream facts (verified
// 2026-08-07): data.nadocast.com is a miniserve open listing, HTTP-only (no
// HTTPS), and sends NO CORS headers → a server proxy is mandatory; the
// browser never talks to it directly.
//
//   Listing: http://data.nadocast.com/{YYYYMM}/{YYYYMMDD}/        → run dirs (t12z/)
//   Run dir: http://data.nadocast.com/{YYYYMM}/{YYYYMMDD}/t12z/   → per-field files
//   Image:   …/nadocast_{MODEL}_conus_{FIELD}_{YYYYMMDD}_t{HH}z_f{XX-YY}.png
//
// Runs: 0Z / 12Z / 18Z (~3 h latency) + legacy 14Z. Day windows for the 12Z
// run: f02-23 = day 1, f24-47 = day 2. Archive reaches 202204. PNGs are
// non-georeferenced plots → viewer panel, never a map overlay.

import { SOURCE_CONFIGS } from "./upstream";

export const NADOCAST_BASE = "http://data.nadocast.com";

export const NADOCAST_MODELS = ["2022_models", "2024_preliminary_models"] as const;
export type NadocastModel = (typeof NADOCAST_MODELS)[number];

export const NADOCAST_FIELDS = ["tornado", "sig_tornado", "hail", "sig_hail", "wind", "sig_wind"] as const;
export type NadocastField = (typeof NADOCAST_FIELDS)[number];

/** Run preference for the "latest" manifest: 12Z is the canonical day-1 run;
 * 0Z and 18Z also carry day windows; 14Z is legacy fallback. */
const RUN_PRIORITY = ["t12z", "t0z", "t18z", "t14z"] as const;

const DISCOVERY_TTL_MS = 30 * 60_000;
const IMG_CACHE_CAP = 60;
const UPSTREAM_TIMEOUT_MS = 15_000;

export interface NadocastRunEntry {
  /** Run directory token, e.g. 't12z'. */
  run: string;
  /** Forecast windows published for the tornado field in this run. */
  windows: string[];
}

export interface NadocastManifest {
  ok: true;
  /** YYYYMMDD of the run date. */
  date: string;
  /** Default (preferred) run, e.g. 't12z'. */
  run: string;
  /** Forecast windows available for the tornado field, e.g. ['02-23','24-47']. */
  windows: string[];
  /** Every listed run on `date` carrying tornado windows, in RUN_PRIORITY
   * order — windows differ per run (12Z: f02-23/f24-47; 0Z: f12-35; 18Z:
   * f02-17, verified 2026-08-10), so a run picker needs the per-run lists. */
  runs: NadocastRunEntry[];
  models: readonly NadocastModel[];
  fields: readonly NadocastField[];
  fetchedAt: string;
}

export interface NadocastImageParams {
  date: string;
  run: string;
  model: string;
  field: string;
  win: string;
}

// ------------------------------------------------------------------ parsing

/** t{z}z run directory names from a miniserve listing. Handles BOTH link
 * styles seen live (verified 2026-08-07): relative `href="t12z/"` and
 * absolute `href="/202608/20260806/t12z/"`. */
export function parseRunDirs(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/["/]t(\d{1,2})z\/?"/gi)) {
    out.add(`t${m[1]}z`);
  }
  return [...out];
}

/** Run dir token → filename token(s). The archive zero-pads single-digit
 * hours in FILE names while the DIRECTORY stays unpadded (dir `t0z/` holds
 * `…_t00z_…png`, verified 2026-08-10); two-digit runs spell both the same
 * (`t12z`). Both spellings are accepted/probed so any archive period works. */
export function runFileTokens(run: string): string[] {
  const m = /^t(\d{1,2})z$/.exec(run);
  if (!m) return [run];
  const padded = `t${m[1].padStart(2, "0")}z`;
  return padded === run ? [run] : [padded, run];
}

/** Forecast windows for one field from a run-directory listing. */
export function parseWindows(html: string, model: string, field: string, date: string, run: string): string[] {
  const out = new Set<string>();
  const tokens = runFileTokens(run).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`nadocast_${model}_conus_${field}_${date}_(?:${tokens.join("|")})_f(\\d{2}-\\d{2})\\.png`, "g");
  for (const m of html.matchAll(re)) out.add(m[1]);
  return [...out].sort();
}

/** Strict allow-list validation for proxy params (path-traversal-proof). */
export function validateImageParams(p: Record<string, unknown>): NadocastImageParams | null {
  const date = typeof p.date === "string" && /^\d{8}$/.test(p.date) ? p.date : null;
  const run = typeof p.run === "string" && /^t\d{1,2}z$/.test(p.run) ? p.run : null;
  const model = typeof p.model === "string" && (NADOCAST_MODELS as readonly string[]).includes(p.model) ? p.model : null;
  const field = typeof p.field === "string" && (NADOCAST_FIELDS as readonly string[]).includes(p.field) ? p.field : null;
  const win = typeof p.win === "string" && /^\d{2}-\d{2}$/.test(p.win) ? p.win : null;
  if (!date || !run || !model || !field || !win) return null;
  return { date, run, model, field, win };
}

export function imageUpstreamUrl(p: NadocastImageParams): string {
  const yyyymm = p.date.slice(0, 6);
  const token = runFileTokens(p.run)[0]; // canonical padded spelling
  return `${NADOCAST_BASE}/${yyyymm}/${p.date}/${p.run}/nadocast_${p.model}_conus_${p.field}_${p.date}_${token}_f${p.win}.png`;
}

// ------------------------------------------------------------------ discovery

let discoveryCache: { res: NadocastManifest; at: number } | null = null;

/** Test hook. */
export function resetNadocastCacheForTests(): void {
  discoveryCache = null;
  imgCache.clear();
}

type FetchText = (url: string) => Promise<string | null>;

async function defaultFetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { ...SOURCE_CONFIGS["spc-watch"].headers, Accept: "text/html" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** Discover the latest run with day-window tornado products: today first,
 * then yesterday; runs in RUN_PRIORITY order. Honest null when the archive
 * is unreachable — the viewer shows "NADOCAST unavailable", never a stale
 * image presented as current. */
export async function discoverLatestRun(
  now: Date = new Date(),
  fetchText: FetchText = defaultFetchText,
): Promise<NadocastManifest | null> {
  const cacheNow = Date.now();
  if (discoveryCache && cacheNow - discoveryCache.at < DISCOVERY_TTL_MS) return discoveryCache.res;

  const dates: string[] = [];
  for (const back of [0, 1]) {
    const d = new Date(now.getTime() - back * 86_400_000);
    dates.push(d.toISOString().slice(0, 10).replace(/-/g, ""));
  }

  for (const date of dates) {
    const yyyymm = date.slice(0, 6);
    const listing = await fetchText(`${NADOCAST_BASE}/${yyyymm}/${date}/`);
    if (!listing) continue;
    const runs = parseRunDirs(listing);
    const ordered = RUN_PRIORITY.filter((r) => runs.includes(r));
    // Collect EVERY run carrying tornado windows (the viewer's run picker
    // needs each run's own window list); the priority-first entry stays the
    // default run.
    const entries: NadocastRunEntry[] = [];
    for (const run of ordered) {
      const runHtml = await fetchText(`${NADOCAST_BASE}/${yyyymm}/${date}/${run}/`);
      if (!runHtml) continue;
      const windows = parseWindows(runHtml, "2022_models", "tornado", date, run);
      if (windows.length === 0) continue;
      entries.push({ run, windows });
    }
    if (entries.length === 0) continue;
    const res: NadocastManifest = {
      ok: true,
      date,
      run: entries[0].run,
      windows: entries[0].windows,
      runs: entries,
      models: NADOCAST_MODELS,
      fields: NADOCAST_FIELDS,
      fetchedAt: new Date().toISOString(),
    };
    discoveryCache = { res, at: cacheNow };
    return res;
  }
  return null;
}

// ------------------------------------------------------------------ image proxy

const imgCache = new Map<string, { body: Buffer; at: number }>();

export interface NadocastImageResult {
  status: number;
  body?: Buffer;
  contentType?: string;
  /** 'hit' when served from the proxy cache (PNGs are immutable). */
  cache?: "hit" | "miss";
}

/** Fetch one product PNG upstream (or serve the immutable cache hit). Run
 * dir tokens and file tokens can differ (t0z dir → t00z files) — every
 * spelling is probed before declaring an honest 404. */
export async function getNadocastImage(p: NadocastImageParams): Promise<NadocastImageResult> {
  const yyyymm = p.date.slice(0, 6);
  const urls = runFileTokens(p.run).map(
    (token) =>
      `${NADOCAST_BASE}/${yyyymm}/${p.date}/${p.run}/nadocast_${p.model}_conus_${p.field}_${p.date}_${token}_f${p.win}.png`,
  );
  for (const url of urls) {
    const hit = imgCache.get(url);
    if (hit) return { status: 200, body: hit.body, contentType: "image/png", cache: "hit" };
  }
  for (const url of urls) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: SOURCE_CONFIGS["spc-watch"].headers,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      return { status: 502 };
    }
    if (res.status === 404) continue; // try the other filename spelling
    if (!res.ok) return { status: 502 };
    const body = Buffer.from(await res.arrayBuffer());
    if (imgCache.size >= IMG_CACHE_CAP) {
      const oldest = imgCache.keys().next().value;
      if (oldest) imgCache.delete(oldest);
    }
    imgCache.set(url, { body, at: Date.now() });
    return { status: 200, body, contentType: "image/png", cache: "miss" };
  }
  return { status: 404 };
}
