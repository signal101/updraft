// Live map utilities — radar frame math, ProbSevere parsing guards, SPC ramps,
// GeoJSON bbox. No maplibre import here (kept out of the eager bundle).

import type { Geometry, Position } from 'geojson';

export const CONUS_VIEW = { lng: -98.5, lat: 39.8, zoom: 4 };

// ---------------------------------------------------------------- radar loop
// api-contract.md: IEM tiles browser-direct; frame list JSON verified 2026-08 —
// https://mesonet.agron.iastate.edu/json/ridge_current_time.json now redirects
// to IEM API docs (gone), so we compute rounded 5-min UTC timestamps
// client-side (contract-sanctioned fallback), last 12 frames.

export interface RadarFrame {
  /** USCOMP-N0Q-YYYYMMDDHHmm suffix. */
  stamp: string;
  /** Frame valid time (UTC). */
  date: Date;
}

export const RADAR_FRAME_COUNT = 12;
export const RADAR_FRAME_STEP_MIN = 5;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function frameStamp(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}`
  );
}

/** Last `count` frames at 5-min UTC boundaries, oldest → newest. The newest
 * frame is one full step behind "now" so we never request a tile IEM has not
 * finished building yet. */
export function computeRadarFrames(
  count: number = RADAR_FRAME_COUNT,
  stepMin: number = RADAR_FRAME_STEP_MIN,
  now: number = Date.now(),
): RadarFrame[] {
  const stepMs = stepMin * 60_000;
  const latest = Math.floor(now / stepMs) * stepMs - stepMs;
  const frames: RadarFrame[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(latest - i * stepMs);
    frames.push({ stamp: frameStamp(date), date });
  }
  return frames;
}

export function radarTileUrl(stamp: string): string {
  return `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-${stamp}/{z}/{x}/{y}.png`;
}

// ------------------------------------------------------------- color ramps
// Threat hues from design.md §2 — hard-coded hex because MapLibre paint values
// cannot read CSS variables.

export const THREAT = {
  tornado: '#E5484D',
  severe: '#F2A93B',
  wind: '#38BDF8',
  hail: '#4ADE80',
  accent: '#F2A93B',
  muted: '#6B7A90', // --text-3
} as const;

/** SPC categorical ramp — matches the official SPC Day-1 product's hues,
 * brightened to read on the dark basemap (TSTM clearly lighter than MRGL). */
export const SPC_CAT_COLORS: Record<string, string> = {
  TSTM: '#7FC98F',
  MRGL: '#4E9A51',
  SLGT: '#E8DC5A',
  ENH: '#F0A04B',
  MDT: '#E85D4A',
  HIGH: '#E066D6',
};

/** DN → category fallback for SPC categorical layers missing LABEL (day 1–3
 * lyr.geojson DN convention, verified against live day1/2/3 payloads + MetPy
 * test data: 2=TSTM, 3=MRGL, 4=SLGT, 5=ENH, 6=MDT, 8=HIGH). */
export const SPC_CAT_DN: Record<number, keyof typeof SPC_CAT_COLORS> = {
  2: 'TSTM',
  3: 'MRGL',
  4: 'SLGT',
  5: 'ENH',
  6: 'MDT',
  8: 'HIGH',
};

/** ProbSevere probability ramp (live.md §2) — 5 steps. */
export const PROB_RAMP: Array<{ min: number; color: string; label: string }> = [
  { min: 0, color: '#6B7A90', label: '<20%' },
  { min: 20, color: '#A3C94F', label: '20–40' },
  { min: 40, color: '#E8A33D', label: '40–60' },
  { min: 60, color: '#E2674A', label: '60–80' },
  { min: 80, color: '#E5484D', label: '>80' },
];

// ------------------------------------------------------- ProbSevere parsing
// Contract: all ProbSevere values are JSON STRINGS and may be "N/A".

export function parseProb(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** ProbTor with ProbSevere fallback (some objects lack ProbTor). */
export function probTorOf(props: Record<string, unknown>): number | null {
  return parseProb(props.ProbTor) ?? parseProb(props.ProbSevere);
}

export function probColor(p: number | null): string {
  if (p == null) return PROB_RAMP[0].color;
  let color = PROB_RAMP[0].color;
  for (const step of PROB_RAMP) {
    if (p >= step.min) color = step.color;
  }
  return color;
}

// ------------------------------------------------------------------ geo
export type Bbox = [number, number, number, number]; // [w, s, e, n]

export function bboxOfGeometry(g: Geometry | null | undefined): Bbox | null {
  if (!g) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const walk = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const [x, y] = coords as Position;
      if (x < w) w = x;
      if (x > e) e = x;
      if (y < s) s = y;
      if (y > n) n = y;
      return;
    }
    for (const c of coords) walk(c);
  };
  if (g.type === 'GeometryCollection') {
    for (const sub of g.geometries) {
      const b = bboxOfGeometry(sub);
      if (b) {
        w = Math.min(w, b[0]);
        s = Math.min(s, b[1]);
        e = Math.max(e, b[2]);
        n = Math.max(n, b[3]);
      }
    }
  } else {
    walk((g as { coordinates?: unknown }).coordinates);
  }
  if (!Number.isFinite(w) || !Number.isFinite(s) || !Number.isFinite(e) || !Number.isFinite(n)) return null;
  return [w, s, e, n];
}

// ------------------------------------------------------------- url state
export interface LiveUrlState {
  lng: number;
  lat: number;
  zoom: number;
  layers: string[] | null;
  /** Deep link: selected ProbSevere storm object ID (spec B9). */
  storm: string | null;
  /** Deep link: radar frame stamp (USCOMP-N0Q suffix) to restore (spec B9). */
  t: string | null;
  /** Outlook day tab, 1–3 (spec B3). */
  day: 1 | 2 | 3;
  /** Radar selection token (radar.ts serializeRadar format), e.g.
   * `national:n0q` or `site:KOHX:N0U`. Validated by radar.parseRadar. */
  radar: string | null;
}

export function parseLiveDay(v: string | null): 1 | 2 | 3 {
  return v === '2' || v === '3' ? Number(v) as 2 | 3 : 1;
}

/** Parse `/live?z=6&lat=35.4&lon=-97.5&layers=radar,warn,ps&day=2&storm=123&t=…`
 * (live.md notes + spec B3/B9). Returns null without a lat/lon view. */
export function parseLiveUrl(search: string): LiveUrlState | null {
  const p = new URLSearchParams(search);
  const lat = parseFloat(p.get('lat') ?? '');
  const lng = parseFloat(p.get('lon') ?? p.get('lng') ?? '');
  const zoom = parseFloat(p.get('z') ?? '');
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const layersRaw = p.get('layers');
  const storm = p.get('storm');
  const t = p.get('t');
  const radar = p.get('radar');
  return {
    lat,
    lng,
    zoom: Number.isFinite(zoom) ? zoom : CONUS_VIEW.zoom,
    layers: layersRaw ? layersRaw.split(',').map((s) => s.trim()).filter(Boolean) : null,
    storm: storm && storm.trim() ? storm.trim() : null,
    t: t && /^\d{12}$/.test(t.trim()) ? t.trim() : null,
    day: parseLiveDay(p.get('day')),
    radar: radar && radar.trim() ? radar.trim() : null,
  };
}

export interface LiveUrlExtras {
  storm?: string | null;
  t?: string | null;
  day?: 1 | 2 | 3;
  radar?: string | null;
}

export function buildLiveUrl(
  view: { lng: number; lat: number; zoom: number },
  layers: string[],
  extras: LiveUrlExtras = {},
): string {
  const p = new URLSearchParams();
  p.set('z', view.zoom.toFixed(2));
  p.set('lat', view.lat.toFixed(3));
  p.set('lon', view.lng.toFixed(3));
  p.set('layers', layers.join(','));
  if (extras.day && extras.day !== 1) p.set('day', String(extras.day));
  if (extras.radar && extras.radar !== 'national:n0q') p.set('radar', extras.radar);
  if (extras.storm) p.set('storm', extras.storm);
  if (extras.t) p.set('t', extras.t);
  return `/live?${p.toString()}`;
}
