// Loop tile prefetch (v11 Wave 2C) — pure slippy-map tile math + the
// bounds → tile-URL planner used to warm the browser HTTP cache for every
// frame of an active loop (national radar mosaic, RealEarth satellite) at
// the current viewport. After one warm pass, scrub/play is instant because
// MapLibre's own tile requests hit the warmed cache.
//
// No maplibre import here (kept out of the eager bundle, same doctrine as
// map-utils.ts).

/** Standard web-mercator slippy tile column for a longitude. */
export function lonToTileX(lon: number, z: number): number {
  const n = 2 ** z;
  return Math.floor(((lon + 180) / 360) * n);
}

/** Standard web-mercator slippy tile row for a latitude (clamped to the
 * mercator limit so polar views never produce out-of-range rows). */
export function latToTileY(lat: number, z: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  const n = 2 ** z;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  // Float noise at the mercator limit can land one row outside the grid.
  return Math.max(0, Math.min(n - 1, y));
}

export interface TileXyz {
  z: number;
  x: number;
  y: number;
}

/** Every integer-z tile covering a [w, s, e, n] bounds. Handles antimeridian
 * wrap by splitting the x range. */
export function tilesForBounds(bounds: [number, number, number, number], zoom: number): TileXyz[] {
  const [w, s, e, n] = bounds;
  const z = Math.max(0, Math.min(22, Math.round(zoom)));
  const size = 2 ** z;
  let x0 = lonToTileX(Math.max(-180, Math.min(180, w)), z);
  let x1 = lonToTileX(Math.max(-180, Math.min(180, e)), z);
  const y0 = Math.max(0, Math.min(size - 1, latToTileY(n, z))); // north = smaller row
  const y1 = Math.max(0, Math.min(size - 1, latToTileY(s, z)));
  const xs: number[] = [];
  if (x0 <= x1) {
    for (let x = x0; x <= x1; x++) xs.push(x);
  } else {
    // Antimeridian crossing: west half + east half.
    for (let x = x0; x < size; x++) xs.push(x);
    for (let x = 0; x <= x1; x++) xs.push(x);
  }
  const out: TileXyz[] = [];
  const yLo = Math.min(y0, y1);
  const yHi = Math.max(y0, y1);
  for (let y = yLo; y <= yHi; y++) {
    for (const x of xs) out.push({ z, x: ((x % size) + size) % size, y });
  }
  return out;
}

/** Approximate [w, s, e, n] bounds for a center+zoom+pixel viewport without
 * needing the map instance — used by the first-paint tile boost, which fires
 * before MapLibre finishes initializing (Live.tsx, v11 Wave 2D). Web-mercator
 * math; clamps to the mercator latitude limit. */
export function approxViewBounds(
  center: { lng: number; lat: number },
  zoom: number,
  widthPx: number,
  heightPx: number,
): [number, number, number, number] {
  const worldPx = 256 * 2 ** zoom;
  const dLng = (widthPx / worldPx) * 360;
  const clampLat = (lat: number) => Math.max(-85.05112878, Math.min(85.05112878, lat));
  const mercY = (lat: number) => {
    const r = (clampLat(lat) * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI / 4 + r / 2));
  };
  const latOfMerc = (my: number) => (Math.atan(Math.sinh(my)) * 180) / Math.PI;
  const dMerc = (heightPx / worldPx) * 2 * Math.PI;
  const c = mercY(center.lat);
  return [center.lng - dLng / 2, latOfMerc(c - dMerc / 2), center.lng + dLng / 2, latOfMerc(c + dMerc / 2)];
}

/** Substitute {z}/{x}/{y} tokens in an IEM/RealEarth tile template. */
export function fillTileTemplate(template: string, t: TileXyz): string {
  return template
    .replace('{z}', String(t.z))
    .replace('{x}', String(t.x))
    .replace('{y}', String(t.y));
}

export const PREFETCH_DEFAULT_CAP = 64;

/** Tile URLs covering `bounds` at integer `zoom` for one frame's template,
 * capped (center-out, so a huge viewport warms the middle first). The caller
 * applies its own global request cap across all frames (~200, see Live.tsx). */
export function computeTilesForBounds(
  bounds: [number, number, number, number],
  zoom: number,
  template: string,
  cap: number = PREFETCH_DEFAULT_CAP,
): string[] {
  const tiles = tilesForBounds(bounds, zoom);
  if (tiles.length > cap) {
    // Keep the center-most `cap` tiles (viewport middle warms first).
    const cx = (lonToTileX(bounds[0], tiles[0].z) + lonToTileX(bounds[2], tiles[0].z)) / 2;
    const cy = (latToTileY(bounds[1], tiles[0].z) + latToTileY(bounds[3], tiles[0].z)) / 2;
    tiles.sort(
      (a, b) =>
        Math.abs(a.x - cx) + Math.abs(a.y - cy) - (Math.abs(b.x - cx) + Math.abs(b.y - cy)),
    );
    tiles.length = cap;
  }
  return tiles.map((t) => fillTileTemplate(template, t));
}
