// L2 single-image loop frames (T2) — the disc-quad math shared by the
// server renderer (api/l2/render.ts renderDisc) and the client loop stack
// (LiveMap.tsx), so BOTH sides derive the SAME georeferencing from data
// they already have (the site's lat/lon in nexrad-sites.ts) — zero extra
// payload on the wire.
//
// The frame is ONE fixed-size WebP covering the radar's max-range disc in
// WEB MERCATOR projection, mapped over the quad's lon/lat bounding box:
//
//   px = 0..SIZE-1   → lon = west + (px / SIZE) * (east - west)     (linear)
//   py = 0..SIZE-1   → mercatorY(lat) = myNorth - (py / SIZE) * (myNorth - mySouth)
//
// MapLibre's ImageSource interpolates the image LINEARLY between its four
// corner coordinates in mercator space — exactly this mapping — so the
// image aligns pixel-perfect when its coordinates are the quad corners,
// and pan/zoom transforms it client-side with ZERO further fetches.
// Pixels beyond the disc are transparent (render.ts masks range >
// MAX_RANGE_M), so the quad only has to CONTAIN the disc, not fit it
// tightly.

/** Earth radius used across the L2 engine (api/l2/render.ts geodesy). */
export const L2_DISC_EARTH_R_M = 6_371_000;

/** Painted coverage radius = render.ts MAX_RANGE_M (NEXRAD REF nominal
 * 300 km; render.ts masks every pixel beyond it, per product/tilt — the
 * engine paints one range cap for all products, so the quad uses it too). */
export const L2_DISC_RANGE_M = 300_000;

/** Fixed frame resolution (square). */
export const L2_DISC_SIZE = 2048;

/** Safety factor on the bbox so the full great-circle disc fits inside it
 * at every NEXRAD latitude (the equirectangular longitude span slightly
 * undershoots the exact spherical disc span at high latitudes). Both sides
 * use this constant — the mapping above is invariant to the margin. */
export const L2_DISC_MARGIN = 1.02;

const DEG = Math.PI / 180;

/** Lon/lat bounding box that contains the full max-range disc around a
 * site. Deterministic from (lat, lon) alone — server and client compute
 * the identical quad. */
export interface L2DiscQuad {
  west: number;
  south: number;
  east: number;
  north: number;
}

export function discQuad(lat: number, lon: number, rangeM: number = L2_DISC_RANGE_M): L2DiscQuad {
  const dLat = (rangeM / L2_DISC_EARTH_R_M / DEG) * L2_DISC_MARGIN;
  const dLon = dLat / Math.cos(lat * DEG);
  return {
    west: lon - dLon,
    south: lat - dLat,
    east: lon + dLon,
    north: lat + dLat,
  };
}

/** Web-mercator y (radians units) of a latitude — the projection the disc
 * frame's ROWS are linear in. */
export function mercatorY(latDeg: number): number {
  const φ = latDeg * DEG;
  return Math.log(Math.tan(Math.PI / 4 + φ / 2));
}

/** Inverse of mercatorY. */
export function mercatorLat(y: number): number {
  return Math.atan(Math.sinh(y)) / DEG;
}

/** Longitude of disc-frame column px (pixel-edge convention, matching the
 * tile LUTs in render.ts). */
export function discPixelLon(quad: L2DiscQuad, px: number, size: number = L2_DISC_SIZE): number {
  return quad.west + (px / size) * (quad.east - quad.west);
}

/** Latitude of disc-frame row py (row 0 = north edge). */
export function discPixelLat(quad: L2DiscQuad, py: number, size: number = L2_DISC_SIZE): number {
  const myN = mercatorY(quad.north);
  const myS = mercatorY(quad.south);
  return mercatorLat(myN - (py / size) * (myN - myS));
}

/** MapLibre ImageSource coordinates for the quad: top-left, top-right,
 * bottom-right, bottom-left. */
export function discQuadCoordinates(quad: L2DiscQuad): [[number, number], [number, number], [number, number], [number, number]] {
  return [
    [quad.west, quad.north],
    [quad.east, quad.north],
    [quad.east, quad.south],
    [quad.west, quad.south],
  ];
}

/** Single-image frame endpoint: one full-disc WebP per (site, product,
 * tilt, vol). vol omitted → latest ready volume. */
export function l2DiscUrl(site: string, product: string = 'ref', tilt = 1, vol?: string): string {
  const base = `/api/l2/${site.toUpperCase()}/${product}/${tilt}/disc.webp`;
  return vol ? `${base}?vol=${vol}` : base;
}
