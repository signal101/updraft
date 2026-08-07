// Single-site radar tile health (v11 Wave 2C) — honest state for a NEXRAD
// site+product selection. IEM serves a tiny ~334 B transparent PNG (HTTP
// 200) for tiles with no echoes in range (clear air or a down site), so a
// blank site map is AMBIGUOUS without inspecting tile payloads. These pure
// helpers classify sampled tiles; the React hook (useSiteTiles.ts) fetches a
// 3×3 z7 sample around the site and derives the verdict.

import { siteTileUrl } from './radar';
import type { NexradSite } from './nexrad-sites';
import type { SiteProduct } from './radar';
import { fillTileTemplate, latToTileY, lonToTileX } from './tile-prefetch';

/** Verified 2026-08: IEM's valid-but-empty radar tile is ~334 bytes; real
 * echo tiles are multi-KB. Anything 200-OK under 1 KiB reads as empty. */
export const IEM_EMPTY_TILE_MAX_BYTES = 1024;

/** True when a 200-OK tile payload matches the IEM empty-coverage signature
 * (tiny transparent PNG). Zero bytes / large payloads are not the signature. */
export function isIemEmptyTile(byteLength: number): boolean {
  return byteLength > 0 && byteLength <= IEM_EMPTY_TILE_MAX_BYTES;
}

export type SiteTileVerdict = 'ok' | 'empty' | 'error';

export interface TileSample {
  /** HTTP ok (200) — a 503 means the site/product is not served. */
  ok: boolean;
  bytes: number;
}

/** Verdict from a sampled tile set: majority-error → the site data is
 * unavailable; >90% empty-signature → no echoes in range (clear air or the
 * site is down — the honest chip says both); otherwise echoes are live. */
export function verdictFromSamples(samples: TileSample[]): SiteTileVerdict {
  if (samples.length === 0) return 'error';
  const errors = samples.filter((s) => !s.ok).length;
  if (errors / samples.length > 0.5) return 'error';
  const empties = samples.filter((s) => s.ok && isIemEmptyTile(s.bytes)).length;
  if (empties / samples.length > 0.9) return 'empty';
  return 'ok';
}

/** 3×3 z7 tile URLs centered on the site (~270 km tiles — covers most of
 * the 230 km range ring without a big download). Products with no IEM
 * fallback analog (sw/cc/zdr/kdp) yield an empty sample set → the verdict
 * reads 'error', which is the honest state: there is nothing to fall back
 * to. */
export function siteSampleTileUrls(site: NexradSite, product: SiteProduct, zoom = 7): string[] {
  const template = siteTileUrl(site.id4, product);
  if (!template) return [];
  const cx = lonToTileX(site.lon, zoom);
  const cy = latToTileY(site.lat, zoom);
  const urls: string[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      urls.push(fillTileTemplate(template, { z: zoom, x: cx + dx, y: cy + dy }));
    }
  }
  return urls;
}
