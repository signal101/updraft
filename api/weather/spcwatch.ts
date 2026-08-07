// SPC watch GEOMETRY connector — ActiveWW.kmz (the watch parallelograms).
// The RSS feed (spc.ts) gives freshness/counts; this gives the polygons.
// KMZ = zipped KML; parsed with fflate + regex (same style as parseWatchesRss).
// Binary fetch bypasses UpstreamCore.fetchText (text-only); cache + last-good
// mirror the upstream core's semantics (60s TTL, 30-min last-good retention).

import { unzipSync } from "fflate";
import type { SpcWatchGeometryResponse } from "../../contracts/weather";
import { SOURCE_CONFIGS } from "./upstream";

export const WATCH_KMZ_URL = "https://www.spc.noaa.gov/products/watch/ActiveWW.kmz";
const CACHE_TTL_MS = 60_000;
const LAST_GOOD_MS = 30 * 60_000;

let cache: { res: SpcWatchGeometryResponse; at: number } | null = null;
let lastGood: { res: SpcWatchGeometryResponse; at: number } | null = null;

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** KML coordinate string → [lon,lat] ring (drops altitude, closes ring). */
function parseCoords(raw: string): number[][] {
  const pts = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.split(",").slice(0, 2).map(Number))
    .filter((p) => p.length === 2 && p.every((n) => Number.isFinite(n)));
  if (pts.length >= 3) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    if (a[0] !== b[0] || a[1] !== b[1]) pts.push([...a]);
  }
  return pts;
}

type WatchFeature = SpcWatchGeometryResponse["geojson"]["features"][number];

export function parseWatchKml(kml: string): WatchFeature[] {
  const features: WatchFeature[] = [];
  const placemarks = kml.match(/<Placemark[\s>][\s\S]*?<\/Placemark>/gi) ?? [];
  for (const pm of placemarks) {
    const name = /<name>([\s\S]*?)<\/name>/i.exec(pm)?.[1] ?? "";
    const desc = decodeXml(/<description>([\s\S]*?)<\/description>/i.exec(pm)?.[1] ?? "");
    const wwMatch = /(?:WW|Watch)\s*#?\s*(\d{1,4})/i.exec(`${name} ${desc}`);
    const isTornado = /tornado/i.test(`${name} ${desc}`);
    const rings: number[][][][] = [];
    const polyBlocks = pm.match(/<Polygon[\s>][\s\S]*?<\/Polygon>/gi) ?? [];
    for (const poly of polyBlocks) {
      const outer =
        /<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/i.exec(poly)?.[1] ??
        /<coordinates>([\s\S]*?)<\/coordinates>/i.exec(poly)?.[1];
      if (!outer) continue;
      const ring = parseCoords(outer);
      if (ring.length >= 4) rings.push([ring]);
    }
    if (rings.length === 0) continue;
    const wwnum = wwMatch ? Number(wwMatch[1]) : null;
    features.push({
      type: "Feature",
      properties: {
        event: isTornado ? "Tornado Watch" : "Severe Thunderstorm Watch",
        wwnum,
        expires: parseActiveTill(`${name} ${desc}`),
        url:
          wwnum != null
            ? `https://www.spc.noaa.gov/products/watch/ww${String(wwnum).padStart(4, "0")}.html`
            : "https://www.spc.noaa.gov/products/watch/",
      },
      geometry:
        rings.length === 1
          ? { type: "Polygon", coordinates: rings[0] }
          : { type: "MultiPolygon", coordinates: rings },
    } as WatchFeature);
  }
  return features;
}

// ----------------------------------------------------- NetworkLink format
// Verified 2026-08-03 (live, with WW 537 active): ActiveWW.kmz no longer
// inlines watch Placemarks — it carries one <NetworkLink> per active watch:
//   <name>Severe Thunderstorm Watch 537 Active Till 20260804/0600 UTC</name>
//   <Link><href>https://www.spc.noaa.gov/products/watch/WW0537_SAW.kmz</href></Link>
// The polygons live in each per-watch SAW kmz. The legacy inline-Placemark
// path above stays for whenever the index inlines them again.

export interface WatchLinkEntry {
  event: string;
  wwnum: number | null;
  url: string;
  /** ISO from "Active Till YYYYMMDD/HHMM UTC" (null when absent). */
  expires: string | null;
  /** Per-watch SAW kmz carrying the actual polygon. */
  href: string | null;
}

/** "Active Till 20260804/0600 UTC" → ISO (null otherwise). */
export function parseActiveTill(text: string): string | null {
  const m = /Active\s+Till\s+(\d{4})(\d{2})(\d{2})\/(\d{2})(\d{2})/i.exec(text);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`;
}

/** Parse the NetworkLink index entries (one per active watch). */
export function parseWatchNetworkLinks(kml: string): WatchLinkEntry[] {
  const links = kml.match(/<NetworkLink[\s>][\s\S]*?<\/NetworkLink>/gi) ?? [];
  const out: WatchLinkEntry[] = [];
  for (const nl of links) {
    const name = decodeXml(/<name>([\s\S]*?)<\/name>/i.exec(nl)?.[1] ?? "");
    const desc = decodeXml(/<description>([\s\S]*?)<\/description>/i.exec(nl)?.[1] ?? "");
    const href = /<href>([\s\S]*?)<\/href>/i.exec(nl)?.[1]?.trim() ?? null;
    const text = `${name} ${desc}`;
    // Skip non-watch NetworkLinks (e.g. the SPC outlook kml link).
    if (!/watch/i.test(text)) continue;
    const wwMatch = /(?:WW|Watch)\s*#?\s*(\d{1,4})/i.exec(text);
    const wwnum = wwMatch ? Number(wwMatch[1]) : null;
    out.push({
      event: /tornado/i.test(text) ? "Tornado Watch" : "Severe Thunderstorm Watch",
      wwnum,
      expires: parseActiveTill(text),
      url:
        wwnum != null
          ? `https://www.spc.noaa.gov/products/watch/ww${String(wwnum).padStart(4, "0")}.html`
          : "https://www.spc.noaa.gov/products/watch/",
      href: href && /\.kmz(\?|$)/i.test(href) ? href : null,
    });
  }
  return out;
}

/** Hard cap on per-watch SAW kmz fetches (there are never >8 active watches). */
const MAX_WATCH_LINK_FETCH = 8;

async function fetchSawKmz(href: string, timeoutMs: number): Promise<string | null> {
  try {
    const res = await fetch(href, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const kmlName = Object.keys(files).find((n) => n.toLowerCase().endsWith(".kml"));
    return kmlName ? new TextDecoder().decode(files[kmlName]) : null;
  } catch {
    return null;
  }
}

/** Resolve the watch polygons for the NetworkLink index format: fetch each
 * per-watch SAW kmz in parallel and merge its polygons with the index
 * entry's type/number/expiry. A failed SAW fetch drops that watch's polygon
 * (never a fake geometry). */
export async function resolveWatchLinkFeatures(
  entries: WatchLinkEntry[],
  timeoutMs: number,
): Promise<WatchFeature[]> {
  const withHref = entries.filter((e) => e.href).slice(0, MAX_WATCH_LINK_FETCH);
  const settled = await Promise.all(withHref.map((e) => fetchSawKmz(e.href!, timeoutMs)));
  const out: WatchFeature[] = [];
  for (let i = 0; i < withHref.length; i++) {
    const kml = settled[i];
    if (!kml) continue;
    const features = parseWatchKml(kml);
    for (const f of features) {
      f.properties = {
        ...f.properties,
        event: withHref[i].event,
        wwnum: withHref[i].wwnum ?? f.properties.wwnum,
        expires: withHref[i].expires,
        url: withHref[i].url,
      };
      out.push(f);
    }
  }
  return out;
}

export async function getWatchGeometry(): Promise<SpcWatchGeometryResponse> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.res;
  const cfg = SOURCE_CONFIGS["spc-watch"];
  try {
    const res = await fetch(WATCH_KMZ_URL, {
      headers: { ...cfg.headers, Accept: "application/vnd.google-earth.kmz,application/zip" },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`SPC ActiveWW.kmz responded ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    const files = unzipSync(buf);
    const kmlName = Object.keys(files).find((n) => n.toLowerCase().endsWith(".kml"));
    if (!kmlName) throw new Error("ActiveWW.kmz contained no KML");
    const kml = new TextDecoder().decode(files[kmlName]);
    // Legacy format: watch Placemarks inlined in the index. Current format
    // (verified 2026-08): NetworkLink index → per-watch SAW kmz polygons.
    let features = parseWatchKml(kml);
    if (features.length === 0) {
      const links = parseWatchNetworkLinks(kml);
      if (links.length > 0) {
        features = await resolveWatchLinkFeatures(links, cfg.timeoutMs);
        // Every per-watch SAW kmz failed → zero polygons from a non-empty
        // index. That is a PARTIAL upstream failure, not "no active watches":
        // treat it as an error so the last-good path serves the previous
        // polygons instead of caching an empty map for 60 s.
        if (features.length === 0) {
          throw new Error(`ActiveWW index listed ${links.length} watch(es) but every SAW kmz fetch failed`);
        }
      }
    }
    const out: SpcWatchGeometryResponse = {
      fetchedAt: new Date().toISOString(),
      stale: false,
      geojson: { type: "FeatureCollection", features },
    };
    cache = { res: out, at: now };
    lastGood = { res: out, at: now };
    return out;
  } catch (err) {
    if (lastGood && now - lastGood.at < LAST_GOOD_MS) {
      return { ...lastGood.res, stale: true };
    }
    throw err;
  }
}
