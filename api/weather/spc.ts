import type { OutlookDay, OutlookType, SpcOutlookResponse, SpcWatch, SpcWatchesResponse, WatchKind } from "../../contracts/weather";
import { SOURCE_CONFIGS, upstream, type UpstreamCore } from "./upstream";

export const SPC_OUTLOOK_BASE = "https://www.spc.noaa.gov/products/outlook";
export const SPC_WATCHES_RSS_URL = "https://www.spc.noaa.gov/products/spcwwrss.xml";

/** Day 1–3 layer GeoJSON. Day 2 has torn/wind/hail/cat like day 1;
 *  day 3 publishes `cat` and `prob` only (callers must not request torn/wind/hail for day 3). */
export function outlookUrl(type: OutlookType, day: OutlookDay = 1): string {
  return `${SPC_OUTLOOK_BASE}/day${day}otlk_${type}.lyr.geojson`;
}

export async function getSpcOutlook(
  type: OutlookType,
  day: OutlookDay = 1,
  core: UpstreamCore = upstream,
): Promise<SpcOutlookResponse> {
  const cfg = SOURCE_CONFIGS["spc-outlook"];
  const res = await core.fetchText(cfg, `spc-outlook:day${day}:${type}`, outlookUrl(type, day), { ttlSec: 600 });
  const geojson = JSON.parse(res.body) as SpcOutlookResponse["geojson"];
  // Surface ISSUE/VALID from feature properties to top-level issue/valid.
  const props = geojson.features?.[0]?.properties;
  return {
    fetchedAt: res.fetchedAt,
    stale: res.stale,
    ...(props?.ISSUE ? { issue: String(props.ISSUE) } : {}),
    ...(props?.VALID ? { valid: String(props.VALID) } : {}),
    geojson,
  };
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function tagText(item: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(item);
  return m ? decodeXml(m[1]).trim() : undefined;
}

export function watchKind(title: string): WatchKind {
  if (/tornado watch/i.test(title)) return "tornado";
  if (/severe thunderstorm watch/i.test(title)) return "severe";
  return "other";
}

/** Parse SPC watches RSS items. Zero-item feeds return an empty array. */
export function parseWatchesRss(xml: string): SpcWatch[] {
  const watches: SpcWatch[] = [];
  for (const m of xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)) {
    const item = m[0];
    const title = tagText(item, "title");
    const link = tagText(item, "link");
    if (!title || !link) continue;
    const pubDate = tagText(item, "pubDate");
    watches.push({ title, link, ...(pubDate ? { pubDate } : {}), kind: watchKind(title) });
  }
  return watches;
}

export async function getSpcWatches(core: UpstreamCore = upstream): Promise<SpcWatchesResponse> {
  const cfg = SOURCE_CONFIGS["spc-watch"];
  const res = await core.fetchText(cfg, "spc-watch:rss", SPC_WATCHES_RSS_URL, { ttlSec: 60 });
  return {
    fetchedAt: res.fetchedAt,
    stale: res.stale,
    watches: parseWatchesRss(res.body),
  };
}
