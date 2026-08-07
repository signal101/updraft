import type { ProbSevereResponse } from "../../contracts/weather";
import { SOURCE_CONFIGS, upstream, type UpstreamCore } from "./upstream";

export const PROBSEVERE_INDEX_URL = "https://mrms.ncep.noaa.gov/ProbSevere/PROBSEVERE/";
const FILE_RE = /MRMS_PROBSEVERE_(\d{8})_(\d{6})\.json/g;

export interface ProbSevereIndexEntry {
  filename: string;
  issuedAt: string; // ISO, UTC (parsed from filename)
}

/** Parse the MRMS HTML index for the newest MRMS_PROBSEVERE_YYYYMMDD_HHMMSS.json. */
export function parseProbSevereIndex(html: string): ProbSevereIndexEntry | null {
  let best: { filename: string; stamp: string } | null = null;
  for (const m of html.matchAll(FILE_RE)) {
    const stamp = `${m[1]}_${m[2]}`;
    if (!best || stamp > best.stamp) {
      best = { filename: m[0], stamp };
    }
  }
  if (!best) return null;
  return { filename: best.filename, issuedAt: issuedAtFromFilename(best.filename) };
}

/** MRMS_PROBSEVERE_20260803_184500.json -> 2026-08-03T18:45:00.000Z */
export function issuedAtFromFilename(filename: string): string {
  const m = /MRMS_PROBSEVERE_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.json/.exec(filename);
  if (!m) throw new Error(`unrecognized ProbSevere filename: ${filename}`);
  const [, y, mo, d, h, mi, s] = m;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)).toISOString();
}

export async function getProbSevere(core: UpstreamCore = upstream): Promise<ProbSevereResponse> {
  const cfg = SOURCE_CONFIGS.probsevere;
  const index = await core.fetchText(cfg, "probsevere:index", PROBSEVERE_INDEX_URL, { ttlSec: 60 });
  const entry = parseProbSevereIndex(index.body);
  if (!entry) {
    throw new Error("ProbSevere index contained no MRMS_PROBSEVERE_*.json files");
  }
  const file = await core.fetchText(cfg, `probsevere:file:${entry.filename}`, PROBSEVERE_INDEX_URL + entry.filename, {
    ttlSec: 60,
  });
  return {
    issuedAt: entry.issuedAt,
    fetchedAt: file.fetchedAt,
    stale: index.stale || file.stale,
    geojson: JSON.parse(file.body),
  };
}
