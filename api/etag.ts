// Weak ETags for the binary proxy routes (/api/tiles/*, /api/frames/*,
// /api/l2 tiles). The tag hashes the server cache key + the entry's storedAt
// (or another stored identity such as an L2 volume stamp), so:
//   - repeat serves of the SAME cached entry revalidate free (304, no body —
//     a warm MapLibre/SW revalidation costs ~1 KB instead of ~300 KB), and
//   - a re-stored entry (bucket roll, fresh upstream copy, new volume) yields
//     a NEW tag, so conditional requests never pin stale content.

import { createHash } from "node:crypto";

/** Weak ETag for a cached binary entry. */
export function weakEtag(cacheKey: string, storedAt: number | string): string {
  const digest = createHash("sha256").update(`${cacheKey}|${storedAt}`).digest("hex").slice(0, 24);
  return `W/"${digest}"`;
}

/** True when an If-None-Match header matches `etag` (weak comparison per
 * RFC 9110 — both sides ignore the W/ prefix; `*` matches any current
 * representation). */
export function etagMatches(ifNoneMatch: string | undefined | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const bare = etag.replace(/^W\//, "");
  return ifNoneMatch.split(",").some((candidate) => {
    const c = candidate.trim().replace(/^W\//, "");
    return c === "*" || c === bare;
  });
}
