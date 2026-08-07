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
    const out: SpcWatchGeometryResponse = {
      fetchedAt: new Date().toISOString(),
      stale: false,
      geojson: { type: "FeatureCollection", features: parseWatchKml(kml) },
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
