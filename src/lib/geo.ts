// Point-in-polygon for GeoJSON geometries — no deps, no external types.
// Used to evaluate the saved location against SPC outlook polygons
// (home threat readouts). Handles Polygon + MultiPolygon with holes.

type Position = [number, number];

function isPosition(v: unknown): v is Position {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  );
}

function isRing(v: unknown): v is Position[] {
  return Array.isArray(v) && v.length >= 3 && v.every(isPosition);
}

/** Ray-casting point-in-ring. Boundary points count as inside. */
export function pointInRing(lon: number, lat: number, ring: Position[]): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    // On the segment → boundary counts as inside.
    const dx = xj - xi;
    const dy = yj - yi;
    if (dx !== 0 || dy !== 0) {
      const cross = (lon - xi) * dy - (lat - yi) * dx;
      if (Math.abs(cross) < 1e-12) {
        const dot = (lon - xi) * dx + (lat - yi) * dy;
        if (dot >= 0 && dot <= dx * dx + dy * dy) return true;
      }
    }
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Point in one polygon: inside the outer ring and outside every hole. */
export function pointInPolygon(lon: number, lat: number, rings: Position[][]): boolean {
  if (!Array.isArray(rings) || rings.length === 0 || !isRing(rings[0])) return false;
  if (!pointInRing(lon, lat, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (isRing(rings[i]) && pointInRing(lon, lat, rings[i])) return false;
  }
  return true;
}

/**
 * Point-in-geometry for GeoJSON Polygon / MultiPolygon geometries.
 * Accepts a raw `geometry` object (`{ type, coordinates }`); anything else
 * (null, wrong type, malformed coordinates) returns false.
 */
export function pointInGeometry(lon: number, lat: number, geometry: unknown): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (typeof geometry !== 'object' || geometry === null) return false;
  const g = geometry as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon') {
    return pointInPolygon(lon, lat, g.coordinates as Position[][]);
  }
  if (g.type === 'MultiPolygon') {
    if (!Array.isArray(g.coordinates)) return false;
    for (const poly of g.coordinates) {
      if (pointInPolygon(lon, lat, poly as Position[][])) return true;
    }
  }
  return false;
}
