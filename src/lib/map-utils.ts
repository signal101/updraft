// Live map utilities — radar frame math, ProbSevere parsing guards, SPC ramps,
// GeoJSON bbox. No maplibre import here (kept out of the eager bundle).

import type { Geometry, Position } from 'geojson';
import { tileUrlViaProxy } from './tile-proxy';
import type { FrameOffset } from './frames';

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
  /** v14 Wave 6: when set, this frame renders via the frame engine (IEM WMS
   * 1024 px regional images through /api/frames/*) instead of the tile
   * stack. LiveMap checks EVERY frame in the playlist for the marker. */
  frameOffset?: FrameOffset;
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
  // IEM build lag (v14 Wave 4B): the mosaic for valid time T is not fetchable
  // until ~T+4…8 min. floor−1 step requested UNBUILT frames for a window of
  // every cycle → recurring 502 holes at the loop's leading edge (measured
  // on the deployed site: 9× 502 on USCOMP-N0Q-…1740 at 17:44-17:46; the
  // same tiles 200 at 17:52). floor−2 steps keeps the newest requested frame
  // comfortably behind IEM's build completion; the stamp label still tells
  // the truth about the data age.
  const latest = Math.floor(now / stepMs) * stepMs - 2 * stepMs;
  const frames: RadarFrame[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(latest - i * stepMs);
    frames.push({ stamp: frameStamp(date), date });
  }
  return frames;
}

export function radarTileUrl(stamp: string): string {
  const direct = `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-${stamp}/{z}/{x}/{y}.png`;
  // v11 Wave 2D: route through the server tile cache proxy when usable
  // (circuit-breaker fallback to direct origin on sustained proxy failure).
  return tileUrlViaProxy('ridge', `USCOMP-N0Q-${stamp}/{z}/{x}/{y}.png`, direct);
}

// ------------------------------------------------------------- loop spans
// The USCOMP mosaic accepts full timestamps ≥10.5 h deep (verified 2026-08),
// so the national loop offers honest longer spans: fewer frames at a coarser
// stride. All strides are multiples of the mosaic's 5-min cadence, and every
// stamp snaps to a 5-min boundary (computeRadarFrames floor math).

export const LOOP_SPANS = {
  '1h': { label: '1H', count: 12, strideMin: 5 },
  '3h': { label: '3H', count: 18, strideMin: 10 },
  '6h': { label: '6H', count: 24, strideMin: 15 },
} as const;
export type LoopSpan = keyof typeof LOOP_SPANS;
export const LOOP_SPAN_IDS = Object.keys(LOOP_SPANS) as LoopSpan[];

export function parseLoopSpan(v: string | null | undefined): LoopSpan {
  return v === '3h' || v === '6h' ? v : '1h';
}

// ---------------------------------------------------------------- live modes
// Top-level Live page modes (v11 Wave 1B): each mode owns the map — its
// sources/layers are shown while every other mode's are visibility:none
// (never removed). Deep-linked via &mode= (omitted for the radar default);
// legacy &tab=model links map to models.

export const LIVE_MODES = ['radar', 'models', 'satellite', 'obs', 'soundings', 'nadocast'] as const;
export type LiveMode = (typeof LIVE_MODES)[number];

export function parseLiveMode(v: string | null | undefined): LiveMode {
  return v === 'models' || v === 'satellite' || v === 'obs' || v === 'soundings' || v === 'nadocast'
    ? v
    : 'radar';
}

/** Which map feature families a mode shows. Everything not listed true here
 * stays mounted but is forced visibility:none by LiveMap. */
export interface ModeVisibility {
  /** National radar loop / single-site stack (RADAR mode). */
  radar: boolean;
  /** Model frame image sources (MODELS mode). */
  model: boolean;
  /** RealEarth ABI frames + GLM overlay (SATELLITE mode). */
  satellite: boolean;
  /** MRMS/echo-tops raster + optional reflectivity backdrop (OBS mode). */
  obs: boolean;
  /** Upper-air station markers (SOUNDINGS mode). */
  soundings: boolean;
  /** IEM storm-report dots (OBS mode only). */
  lsr: boolean;
  /** WSR-88D site picker dots (RADAR mode only). */
  siteDots: boolean;
}

export function modeVisibility(mode: LiveMode): ModeVisibility {
  return {
    radar: mode === 'radar',
    model: mode === 'models',
    satellite: mode === 'satellite',
    obs: mode === 'obs',
    soundings: mode === 'soundings',
    lsr: mode === 'obs',
    siteDots: mode === 'radar',
  };
}

// ---------------------------------------------------------------- basemap

export type BasemapId = 'dark' | 'satellite';

export function parseBasemap(v: string | null | undefined): BasemapId {
  return v === 'satellite' ? 'satellite' : 'dark';
}

// ------------------------------------------------------------------ LSR
// IEM Local Storm Reports — dot color by the single-letter `type` property
// (verified 2026-08: T=tornado, G=wind, H=hail, F/R=flood/rain, else other).

export const LSR_COLORS = {
  tornado: '#E5484D',
  wind: '#38BDF8',
  hail: '#4ADE80',
  flood: '#7FC98F',
  other: '#A78BFA',
} as const;
export type LsrKind = keyof typeof LSR_COLORS;

export function lsrKind(type: unknown): LsrKind {
  const t = typeof type === 'string' ? type.trim().toUpperCase() : '';
  if (t === 'T') return 'tornado';
  if (t === 'G') return 'wind';
  if (t === 'H') return 'hail';
  if (t === 'F' || t === 'R') return 'flood';
  return 'other';
}

export function lsrColor(type: unknown): string {
  return LSR_COLORS[lsrKind(type)];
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

/** SPC categorical ramp — EXACT hues sampled from NOAA's official legend
 * service (mapservices.weather.noaa.gov SPC_wx_outlks MapServer/legend):
 * TSTM #C1E9C1, MRGL #66A366, SLGT #FFE066, ENH #FFA366, MDT #E06666,
 * HIGH #EE99EE. Our zoom-interpolated fill-OPACITY stays ours (dark-basemap
 * readability); the hues are pixel-exact SPC. */
export const SPC_CAT_COLORS: Record<string, string> = {
  TSTM: '#C1E9C1',
  MRGL: '#66A366',
  SLGT: '#FFE066',
  ENH: '#FFA366',
  MDT: '#E06666',
  HIGH: '#EE99EE',
};

/** SPC probabilistic contour ramps — EXACT hues from the same official
 * legend service, keyed by the geojson feature's numeric DN value (the
 * probability %: day1 torn/hail/wind .lyr.geojson layers, verified against
 * live payloads). Tornado 2–60%, hail 5–60%, wind 5–90%. */
export const SPC_PROB_COLORS = {
  torn: {
    2: '#79BA7A',
    5: '#BD998A',
    10: '#FFE481',
    15: '#FF8080',
    30: '#FF80FF',
    45: '#C896F7',
    60: '#104E8B',
  },
  hail: {
    5: '#C5A392',
    15: '#FFEB7F',
    30: '#FF7F7F',
    45: '#FF7FFF',
    60: '#C895F6',
  },
  wind: {
    5: '#C5A392',
    15: '#FFEB7F',
    30: '#FF7F7F',
    45: '#FF7FFF',
    60: '#C895F6',
    75: '#5C85D6',
    90: '#1AFFFF',
  },
} as const;
export type SpcProbKind = keyof typeof SPC_PROB_COLORS;

/** Exact SPC hue for a probabilistic contour's DN value; null for a DN the
 * official table does not define (callers fall back to the upstream fill). */
export function spcProbColor(kind: SpcProbKind, dn: number | null | undefined): string | null {
  if (dn == null || !Number.isFinite(dn)) return null;
  const table: Record<number, string> = SPC_PROB_COLORS[kind];
  return table[dn] ?? null;
}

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

// ------------------------------------------------- sounding deep links
// SOUNDINGS-mode observed-RAOB deep link: `obs:KOUN` opens the station at
// its latest cycle; `obs:KOUN@2026-08-07T00:00:00Z` pins an exact 00/12Z
// cycle (raob.sounding requires one). Legacy `model:…` tokens (removed with
// model soundings) parse to null and no-op gracefully.

export interface ObsSndLink {
  station: string; // 4-char RAOB id
  /** Exact 00/12Z cycle (ISO UTC); null = latest cycle. */
  valid: string | null;
}

const OBS_SND_RE = /^obs:([A-Z0-9]{4})(?:@(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z))?$/;

export function parseObsSndLink(v: string | null | undefined): ObsSndLink | null {
  if (!v) return null;
  const m = OBS_SND_RE.exec(v.trim());
  if (!m) return null;
  if (m[2] == null) return { station: m[1], valid: null };
  const d = new Date(m[2]);
  // Exact 00Z/12Z cycles only — anything else can never have a real profile.
  if (!Number.isFinite(d.getTime())) return null;
  if (d.getUTCHours() % 12 !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0) return null;
  return { station: m[1], valid: m[2] };
}

export function serializeObsSndLink(station: string, valid: string | null): string {
  return valid ? `obs:${station}@${valid}` : `obs:${station}`;
}

// ------------------------------------------------------------- url state
export interface LiveUrlState {
  lng: number;
  lat: number;
  zoom: number;
  layers: string[] | null;
  /** Top-level mode (radar|models|satellite|obs|soundings); legacy
   * &tab=model links resolve to 'models'. */
  mode: LiveMode;
  /** Deep link: selected ProbSevere storm object ID (spec B9). */
  storm: string | null;
  /** Deep link: radar frame stamp (USCOMP-N0Q suffix) to restore (spec B9). */
  t: string | null;
  /** Outlook day tab, 1–3 (spec B3). */
  day: 1 | 2 | 3;
  /** Radar selection token (radar.ts serializeRadar format), e.g.
   * `national:n0q` or `site:KOHX:N0U`. Validated by radar.parseRadar. */
  radar: string | null;
  /** National loop span (1h|3h|6h). */
  span: LoopSpan;
  /** Basemap selection (dark|satellite). */
  basemap: BasemapId;
  /** SOUNDINGS-mode observed-RAOB deep link token (`obs:KOUN[@ISO]`,
   * validated by parseObsSndLink); null when absent or invalid — legacy
   * `model:…` links included, which therefore no-op cleanly. */
  snd: string | null;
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
  const snd = p.get('snd')?.trim() || null;
  return {
    lat,
    lng,
    zoom: Number.isFinite(zoom) ? zoom : CONUS_VIEW.zoom,
    layers: layersRaw ? layersRaw.split(',').map((s) => s.trim()).filter(Boolean) : null,
    storm: storm && storm.trim() ? storm.trim() : null,
    t: t && /^\d{12}$/.test(t.trim()) ? t.trim() : null,
    day: parseLiveDay(p.get('day')),
    radar: radar && radar.trim() ? radar.trim() : null,
    span: parseLoopSpan(p.get('span')),
    basemap: parseBasemap(p.get('basemap')),
    // &mode= wins; legacy &tab=model deep links land on MODELS.
    mode: parseLiveMode(p.get('mode') ?? (p.get('tab') === 'model' ? 'models' : null)),
    snd: snd && parseObsSndLink(snd) ? snd : null,
  };
}

export interface LiveUrlExtras {
  storm?: string | null;
  t?: string | null;
  day?: 1 | 2 | 3;
  radar?: string | null;
  model?: string | null;
  /** Model run token ("20260803_1500"); omit for the latest run. */
  run?: string | null;
  /** National loop span; omitted when '1h' (default). */
  span?: LoopSpan;
  /** Basemap; omitted when 'dark' (default). */
  basemap?: BasemapId;
  /** Top-level mode; omitted when 'radar' (default). */
  mode?: LiveMode;
  /** OBS-mode product (radar.ts ObsProduct); omitted when the default. */
  obs?: string | null;
  /** SOUNDINGS-mode observed-RAOB deep link (parseObsSndLink format
   * `obs:KOUN[@2026-08-07T00:00:00Z]`); omitted when no station is open. */
  snd?: string | null;
  /** Full-window sounding modal open (v12 Wave 3C); '1' = open. Extends
   * snd= (that station/cycle) — alone it opens the observed-RAOB default. */
  sndview?: string | null;
  /** Dual-pane compare (v11 Wave 2A): right pane's mode while split;
   * omitted = single pane (panes.ts parsePaneParam on load). */
  pane?: string | null;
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
  if (extras.model) p.set('model', extras.model);
  if (extras.run) p.set('run', extras.run);
  if (extras.span && extras.span !== '1h') p.set('span', extras.span);
  if (extras.basemap && extras.basemap !== 'dark') p.set('basemap', extras.basemap);
  if (extras.mode && extras.mode !== 'radar') p.set('mode', extras.mode);
  if (extras.obs && extras.obs !== 'q2-n1p') p.set('obs', extras.obs);
  if (extras.snd) p.set('snd', extras.snd);
  if (extras.sndview) p.set('sndview', extras.sndview);
  if (extras.pane) p.set('pane', extras.pane);
  return `/live?${p.toString()}`;
}
