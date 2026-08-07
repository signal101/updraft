// Unidata TDS Level-2 fetch helpers — catalog scrape for the latest volume
// file, then the volume bytes over HTTP (Range-capable fileServer, though
// we need the whole volume anyway).
//
// Verified 2026-08 from this sandbox:
//   catalog  /thredds/catalog/nexrad/level2/IDD/{SITE}/{YYYYMMDD}/catalog.xml
//            (~190 files/day/site, ~5-min cadence)
//   file     /thredds/fileServer/nexrad/level2/IDD/{SITE}/{YYYYMMDD}/Level2_{SITE}_{YYYYMMDD}_{HHMM}.ar2v
// Throughput can be 50-200 KB/s → long timeouts; a 6.6 MB volume can take
// 30-120 s on a cold pull.

import { USER_AGENT } from "../weather/upstream";

export const TDS_BASE = "https://thredds.ucar.edu/thredds";
export const L2_ROOT = "nexrad/level2/IDD";

/** Catalog scrape timeout (small XML). */
export const CATALOG_TIMEOUT_MS = 20_000;
/** Volume download timeout — cold pulls can exceed 2 minutes. Applies to
 * the legacy single-shot path; chunked pulls use CHUNK_TIMEOUT_MS per part. */
export const VOLUME_TIMEOUT_MS = 300_000;
/** Sanity ceiling: AR2V volumes are ~3-25 MB. */
export const MAX_VOLUME_BYTES = 48 * 1024 * 1024;
/** Parallel ranged download (v14 Wave 4): TDS throttles PER CONNECTION —
 * measured 50-200 KB/s normally and as low as ~19 KB/s during degraded
 * windows — so a 15-25 MB volume took 75-500 s single-stream ("local radar
 * takes minutes"). The fileServer honors Range, so we pull 1 MB chunks over
 * TWELVE connections: aggregate throughput scales ~12x, and a lost chunk
 * only costs a 1 MB refetch. */
export const VOLUME_CHUNK_BYTES = 1 * 1024 * 1024;
export const VOLUME_CHUNK_CONCURRENCY = 12;
/** Per-chunk timeout: 1 MB at the worst observed ~19 KB/s ≈ 54 s. */
export const CHUNK_TIMEOUT_MS = 90_000;
/** A timed-out/short chunk gets ONE immediate retry (transient stalls heal
 * on a fresh connection; persistent slowness still surfaces as an error). */
export const CHUNK_ATTEMPTS = 2;

export function utcYmd(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

export function catalogUrl(site: string, ymd: string): string {
  return `${TDS_BASE}/catalog/${L2_ROOT}/${site}/${ymd}/catalog.xml`;
}

export function fileUrl(urlPath: string): string {
  return `${TDS_BASE}/fileServer/${urlPath}`;
}

export interface LatestFile {
  /** e.g. nexrad/level2/IDD/KOHX/20260804/Level2_KOHX_20260804_1659.ar2v */
  urlPath: string;
  filename: string;
  /** YYYYMMDD_HHMM stamp parsed from the filename (sortable). */
  stamp: string;
}

const URLPATH_RE = /urlPath="(nexrad\/level2\/IDD\/([A-Z0-9]{4})\/(\d{8})\/Level2_[A-Z0-9]{4}_(\d{8})_(\d{4})\.ar2v)"/g;

/** Parse the newest volume file out of a TDS catalog XML for `site`.
 * Filenames carry the stamp, so lexicographic max = newest. */
export function parseLatestFile(xml: string, site: string): LatestFile | null {
  const all = parseAllFiles(xml, site);
  return all.length > 0 ? all[all.length - 1] : null;
}

/** Parse EVERY volume file out of a TDS catalog XML for `site`, ascending
 * by stamp (the Wave-3B site loop: the catalog lists all of today's
 * ~5-min-cadence volumes, so real frame archives are one scrape away). */
export function parseAllFiles(xml: string, site: string): LatestFile[] {
  const out: LatestFile[] = [];
  for (const m of xml.matchAll(URLPATH_RE)) {
    const [, urlPath, fileSite, , fileYmd, fileHhmm] = m;
    if (fileSite !== site) continue;
    out.push({
      urlPath,
      filename: urlPath.slice(urlPath.lastIndexOf("/") + 1),
      stamp: `${fileYmd}_${fileHhmm}`,
    });
  }
  out.sort((a, b) => (a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : 0));
  return out;
}

/** Volume coverage time (ms since epoch) from a YYYYMMDD_HHMM stamp. */
export function stampToMs(stamp: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})$/.exec(stamp);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Fetch the catalog XML for a site/day; null on 404 (day not started). */
async function fetchCatalog(
  site: string,
  ymd: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const res = await fetchImpl(catalogUrl(site, ymd), {
    headers: { "User-Agent": USER_AGENT, Accept: "application/xml,text/xml,*/*" },
    signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`TDS catalog responded ${res.status}`);
  return res.text();
}

/** Find the latest volume file for a site: today's catalog, then
 * yesterday's (early-UTC-day rollover or an IDD gap). */
export async function findLatestVolumeFile(
  site: string,
  opts: FetchOptions = {},
): Promise<LatestFile | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => Date.now());
  const today = new Date(now());
  const yesterday = new Date(now() - 24 * 3600_000);
  const xmlToday = await fetchCatalog(site, utcYmd(today), fetchImpl);
  const todayBest = xmlToday ? parseLatestFile(xmlToday, site) : null;
  if (todayBest) return todayBest;
  const xmlY = await fetchCatalog(site, utcYmd(yesterday), fetchImpl);
  return xmlY ? parseLatestFile(xmlY, site) : null;
}

/** List ALL volume files for a site (today's catalog, falling back to
 * yesterday's early in the UTC day), ascending by stamp. */
export async function listVolumeFiles(
  site: string,
  opts: FetchOptions = {},
): Promise<LatestFile[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => Date.now());
  const today = new Date(now());
  const yesterday = new Date(now() - 24 * 3600_000);
  const xmlToday = await fetchCatalog(site, utcYmd(today), fetchImpl);
  const todayFiles = xmlToday ? parseAllFiles(xmlToday, site) : [];
  if (todayFiles.length > 0) return todayFiles;
  const xmlY = await fetchCatalog(site, utcYmd(yesterday), fetchImpl);
  return xmlY ? parseAllFiles(xmlY, site) : [];
}

function checkVolume(buf: Uint8Array): Uint8Array {
  if (buf.byteLength === 0) throw new Error("TDS volume empty");
  if (buf.byteLength > MAX_VOLUME_BYTES) throw new Error("TDS volume oversize");
  return buf;
}

/** Total size out of a `Content-Range: bytes a-b/TOTAL` header, or null. */
export function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const m = /^bytes \d+-\d+\/(\d+)$/.exec(header.trim());
  if (!m) return null;
  const total = Number(m[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

async function fetchChunkOnce(
  url: string,
  start: number,
  end: number,
  fetchImpl: typeof fetch,
): Promise<Uint8Array> {
  const res = await fetchImpl(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/octet-stream,*/*",
      Range: `bytes=${start}-${end}`,
    },
    signal: AbortSignal.timeout(CHUNK_TIMEOUT_MS),
  });
  if (res.status !== 206) throw new Error(`TDS chunk responded ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  // A short chunk would leave a hole in the assembled volume — hard-fail so
  // the retry (then the manager's error path) handles it, never a silent
  // garbage decode.
  if (buf.byteLength !== end - start + 1) {
    throw new Error(`TDS chunk short: ${buf.byteLength} of ${end - start + 1}`);
  }
  return buf;
}

/** One retry on a fresh connection — a single stalled chunk must not sink
 * the whole volume when eleven siblings are streaming fine. */
async function fetchChunk(
  url: string,
  start: number,
  end: number,
  fetchImpl: typeof fetch,
): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= CHUNK_ATTEMPTS; attempt++) {
    try {
      return await fetchChunkOnce(url, start, end, fetchImpl);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Download one volume file. Throws on HTTP error / oversize / empty.
 * Range-capable upstreams (TDS fileServer) get a PARALLEL chunked pull: a
 * 0-based probe chunk yields the total size via Content-Range, the remaining
 * chunks fan out 6-wide and assemble in order. Servers that ignore Range
 * (200 to the probe) fall back to the legacy single-shot read. */
export async function downloadVolume(
  urlPath: string,
  opts: FetchOptions = {},
): Promise<Uint8Array> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = fileUrl(urlPath);
  const probe = await fetchImpl(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/octet-stream,*/*",
      Range: `bytes=0-${VOLUME_CHUNK_BYTES - 1}`,
    },
    signal: AbortSignal.timeout(CHUNK_TIMEOUT_MS),
  });
  if (probe.status === 200) {
    // Range ignored — legacy single-shot path (whole body in one read).
    return checkVolume(new Uint8Array(await probe.arrayBuffer()));
  }
  if (probe.status !== 206) throw new Error(`TDS volume responded ${probe.status}`);
  const total = parseContentRangeTotal(probe.headers.get("content-range"));
  if (total === null) throw new Error("TDS 206 without a usable Content-Range");
  if (total > MAX_VOLUME_BYTES) throw new Error("TDS volume oversize");
  const head = new Uint8Array(await probe.arrayBuffer());
  const out = new Uint8Array(total);
  out.set(head.subarray(0, Math.min(head.byteLength, total)), 0);
  if (head.byteLength >= total) return checkVolume(out);

  // Remaining [start,end] inclusive chunk plan, assembled at byte offsets.
  const ranges: Array<[number, number]> = [];
  for (let start = head.byteLength; start < total; start += VOLUME_CHUNK_BYTES) {
    ranges.push([start, Math.min(start + VOLUME_CHUNK_BYTES, total) - 1]);
  }
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < ranges.length) {
      const [start, end] = ranges[next++];
      out.set(await fetchChunk(url, start, end, fetchImpl), start);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(VOLUME_CHUNK_CONCURRENCY, ranges.length) }, () => worker()),
  );
  return checkVolume(out);
}
