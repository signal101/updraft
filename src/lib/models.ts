// Numerical-model preview catalog — HRRR / RAP / GFS / NAM / AIGEFS via the
// UCAR THREDDS ncWMS server (free, no key; all endpoints verified live
// 2026-08-03/04). ECMWF is intentionally absent: it publishes no free CONUS
// map layers — its free North-America products are static opencharts PNGs,
// and the static-chart viewer was removed in v12 Wave 3D (static = junk).
//
// v11 Wave 2B: AIGEFS 5th model — AI-GEFS ensemble statistics (mean +
// spread) from grib/NCEP/AIGEFS/Global_0p25deg. See the MODELS.aigefs and
// LAYER_NAMES.aigefs comments for the live-verified details; the HGFS
// hybrid grand ensemble is deliberately not shipped (redundant).
//
// v11 Wave 1C: severe field group (CAPE/CIN/SRH/max-UH) with per-model
// availability (MODEL_FIELDS — the picker only shows fields the active model
// actually serves; deep links for unserved combos are rejected). Bulk-shear
// magnitude is NOT shipped: the TDS catalogs expose 0–1/0–6 km shear as u/v
// components only and ncWMS2 derived `-mag` layers exist just for horizontal
// wind/storm motion — a guessed shear `-mag` layer 400s (verified
// 2026-08-04). It returns when client-side u+v compositing lands.
//
// The WMS GetMap/GetLegendGraphic calls are proxied server-side
// (/api/model-frame, /api/model-legend) because CORS on thredds.ucar.edu is
// unverified and cold GRIB reads can take 15–40 s — the proxy owns retries,
// timeouts, and LRU caching. This file only holds the catalog, frame-time
// math, proxy URL builders, and `?model=` (de)serialization; it is shared by
// the client and the API server (api/weather/models.ts imports it).

export const MODEL_IDS = ['hrrr', 'rap', 'gfs', 'nam', 'aigefs'] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export const FIELD_IDS = [
  'refc',
  'mslp',
  'precip',
  'temp',
  'sbcape',
  'mlcape',
  'mucape',
  'sbcin',
  'mlcin',
  'srh1',
  'srh3',
  'uhmax',
  'mslp_spread',
  'precip_spread',
  'temp_spread',
] as const;
export type FieldId = (typeof FIELD_IDS)[number];

/** Picker grouping: the everyday fields first, the severe-weather suite
 * under its own SEVERE header (v11 Wave 1C), ensemble-spread fields under
 * SPREAD (v11 Wave 2B — AIGEFS only). */
export type FieldGroup = 'dynamics' | 'severe' | 'spread';

export interface ModelSpec {
  id: ModelId;
  label: string;
  /** Picker sub-line (cadence / horizon / resolution). */
  blurb: string;
  /** THREDDS catalog group, e.g. HRRR. */
  group: string;
  /** THREDDS resolution dataset folder, e.g. CONUS_2p5km. */
  res: string;
  /** Frames per run (19 HRRR f00–f18, 22 RAP f00–f21, 17 GFS/NAM f00–f48,
   * 9 AIGEFS f00–f48 6-hourly). */
  frameCount: number;
  /** Hours between frames (1 for HRRR, 3 for GFS/NAM, 6 for AIGEFS). */
  frameStepHours: number;
  /** Amber honesty chip shown in the panel when this model is active
   * (experimental guidance disclaimers). */
  honestyNote?: string;
}

export interface FieldSpec {
  id: FieldId;
  label: string;
  /** Compact caps title for the transport bar (e.g. "SIM REFLECTIVITY"). */
  short: string;
  /** Picker sub-line. */
  sub: string;
  unit: string;
  /** WMS colorscalerange "min,max". */
  range: readonly [number, number];
  /** ncWMS2 palette token — the palette mechanism is `styles=default-scalar/
   * {palette}` (the `palette=` query param is IGNORED by ncWMS2; verified
   * live 2026-08-04). */
  palette: string;
  /** Default overlay opacity for this field (full-coverage fields wash out
   * the basemap at high opacity). */
  defaultOpacity: number;
  /** True when values below range min render transparent (refc/precip). */
  belowMinTransparent: boolean;
  /** True when values above range max render transparent — the negative
   * CIN fields use it so weak inhibition (0…−25 J/kg) doesn't wash the map
   * (abovemaxcolor=transparent verified live 2026-08-04). */
  aboveMaxTransparent: boolean;
  /** True for reflectivity fields — drives the dBZ ramp legend. */
  reflectivity: boolean;
  /** WMS ELEVATION value (vertical dimension) — ML/MU CAPE/CIN pick the
   * pressure-difference layer's 4500/12750 levels, SRH the 500/1500 m
   * layers, max-UH its single 3500 m layer. Absent = single-level field. */
  elevation?: number;
  /** Picker group. */
  group: FieldGroup;
}

export const MODELS: Record<ModelId, ModelSpec> = {
  hrrr: {
    id: 'hrrr',
    label: 'HRRR',
    blurb: '1-hr frames to f18 · 2.5km',
    group: 'HRRR',
    res: 'CONUS_2p5km',
    frameCount: 19, // f00–f18 hourly
    frameStepHours: 1,
  },
  rap: {
    id: 'rap',
    label: 'RAP',
    // GRIB files are RR_CONUS_13km_*.grib2, hourly runs (verified live
    // 2026-08-04: catalog lists 00Z…23Z back ~2 days).
    blurb: '1-hr frames to f21 · 13km',
    group: 'RAP',
    res: 'CONUS_13km',
    frameCount: 22, // f00–f21 hourly
    frameStepHours: 1,
  },
  gfs: {
    id: 'gfs',
    label: 'GFS',
    blurb: '3-hr frames to f48 · 0.25°',
    group: 'GFS',
    res: 'Global_0p25deg',
    frameCount: 17, // f00–f48 3-hourly
    frameStepHours: 3,
  },
  nam: {
    id: 'nam',
    label: 'NAM',
    blurb: '3-hr frames to f48 · 12km',
    group: 'NAM',
    res: 'CONUS_12km',
    frameCount: 17, // f00–f48 3-hourly
    frameStepHours: 3,
  },
  // v11 Wave 2B — AI-GEFS ensemble statistics (verified live 2026-08-04
  // against the TDS catalog + GetCapabilities + real GetMaps):
  //   - Dataset id: grib/NCEP/AIGEFS/Global_0p25deg ("AIGEFS Quarter Degree
  //     Ensemble Forecast - Statistics"), runs 00/06/12/18Z, 6-hourly grids
  //     out to 16 days — we cap at f48 to match the deterministic horizon.
  //   - Layers carry `_unweightedMean` / `_stdDev` suffixes (mean + spread).
  //   - The sibling HGFS dataset (grib/NCEP/HGFS/Global_0p25deg, files named
  //     HGEFS_*) is the hybrid grand ensemble (AIGEFS + GEFS combined) with
  //     the same suffix scheme and the same field set — redundant with
  //     AIGEFS for a map overlay, so it is NOT shipped.
  aigefs: {
    id: 'aigefs',
    label: 'AI-GEFS ENSEMBLE',
    blurb: '6-hr frames to f48 · 0.25° ens stats',
    group: 'AIGEFS',
    res: 'Global_0p25deg',
    frameCount: 9, // f00–f48 6-hourly
    frameStepHours: 6,
    honestyNote: 'AI-based ensemble (AIGEFS members) — experimental guidance.',
  },
};

export const FIELDS: Record<FieldId, FieldSpec> = {
  refc: {
    id: 'refc',
    label: 'Simulated reflectivity',
    short: 'SIM REFLECTIVITY',
    sub: 'Composite reflectivity · dBZ',
    unit: 'dBZ',
    range: [10, 70],
    palette: 'default', // radar-like ramp; most radar-like of the defaults
    defaultOpacity: 0.7,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: true,
    group: 'dynamics',
  },
  mslp: {
    id: 'mslp',
    label: 'MSLP',
    short: 'MSLP',
    sub: 'Mean sea-level pressure · hPa',
    unit: 'hPa',
    range: [98000, 104000],
    palette: 'psu-viridis',
    defaultOpacity: 0.55,
    belowMinTransparent: false,
    aboveMaxTransparent: false,
    reflectivity: false,
    group: 'dynamics',
  },
  precip: {
    id: 'precip',
    label: 'Precipitation',
    short: 'PRECIP',
    sub: 'Accumulated / rate · model-dependent',
    unit: 'mm',
    // Min MUST be 0.5, not 0 — a 0 min puts trace values on the ramp's first
    // visible color, so the whole CONUS reads as a wash even with
    // belowmincolor=transparent (verified live 2026-08-04).
    range: [0.5, 25],
    palette: 'seq-YlGnBu',
    defaultOpacity: 0.7,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    group: 'dynamics',
  },
  temp: {
    id: 'temp',
    label: '2m temperature',
    short: '2M TEMP',
    sub: 'Temperature at 2m · K',
    unit: 'K',
    range: [260, 315],
    palette: 'div-RdYlBu-inv',
    defaultOpacity: 0.55,
    belowMinTransparent: false,
    aboveMaxTransparent: false,
    reflectivity: false,
    group: 'dynamics',
  },
  // ---------------------------------------------------------- severe suite
  // All layer names, elevations, palettes and ranges verified live against
  // the TDS ncWMS2 server 2026-08-04 (GetCapabilities + real GetMaps).
  // Palettes chosen from the server's advertised palette list; CAPE ramps
  // highlight the classic 500/1000/2500/4000 J/kg thresholds.
  sbcape: {
    id: 'sbcape',
    label: 'SBCAPE',
    short: 'SB CAPE',
    sub: 'Surface-based CAPE · J/kg',
    unit: 'J/kg',
    range: [250, 4000],
    palette: 'seq-YlOrRd',
    defaultOpacity: 0.6,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    group: 'severe',
  },
  mlcape: {
    id: 'mlcape',
    label: 'MLCAPE',
    short: 'ML CAPE',
    sub: 'Mixed-layer CAPE · J/kg',
    unit: 'J/kg',
    range: [250, 4000],
    palette: 'seq-YlOrRd',
    defaultOpacity: 0.6,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    elevation: 4500,
    group: 'severe',
  },
  mucape: {
    id: 'mucape',
    label: 'MUCAPE',
    short: 'MU CAPE',
    sub: 'Most-unstable CAPE · J/kg',
    unit: 'J/kg',
    range: [250, 4000],
    palette: 'seq-YlOrRd',
    defaultOpacity: 0.6,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    elevation: 12750,
    group: 'severe',
  },
  sbcin: {
    id: 'sbcin',
    label: 'SBCIN',
    short: 'SB CIN',
    sub: 'Surface-based CIN · J/kg',
    unit: 'J/kg',
    // CIN is stored NEGATIVE (verified: layer scaleRange −550…0). Weak
    // inhibition (0…−25) renders transparent via abovemaxcolor.
    range: [-300, -25],
    palette: 'seq-BuPu',
    defaultOpacity: 0.6,
    belowMinTransparent: false,
    aboveMaxTransparent: true,
    reflectivity: false,
    group: 'severe',
  },
  mlcin: {
    id: 'mlcin',
    label: 'MLCIN',
    short: 'ML CIN',
    sub: 'Mixed-layer CIN · J/kg',
    unit: 'J/kg',
    range: [-300, -25],
    palette: 'seq-BuPu',
    defaultOpacity: 0.6,
    belowMinTransparent: false,
    aboveMaxTransparent: true,
    reflectivity: false,
    elevation: 4500,
    group: 'severe',
  },
  srh1: {
    id: 'srh1',
    label: 'SRH 0–1 km',
    short: 'SRH 0–1KM',
    sub: 'Storm-relative helicity 0–1 km · m²/s²',
    unit: 'm²/s²',
    range: [25, 250],
    palette: 'psu-magma',
    defaultOpacity: 0.65,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    elevation: 500,
    group: 'severe',
  },
  srh3: {
    id: 'srh3',
    label: 'SRH 0–3 km',
    short: 'SRH 0–3KM',
    sub: 'Storm-relative helicity 0–3 km · m²/s²',
    unit: 'm²/s²',
    range: [50, 400],
    palette: 'psu-magma',
    defaultOpacity: 0.65,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    elevation: 1500,
    group: 'severe',
  },
  uhmax: {
    id: 'uhmax',
    label: 'Max updraft helicity',
    short: 'MAX UH',
    sub: 'Hourly max updraft helicity 2–5 km · m²/s²',
    unit: 'm²/s²',
    // Supercell proxy — 75+ m²/s² tracks rotating updrafts.
    range: [25, 150],
    palette: 'psu-inferno',
    defaultOpacity: 0.65,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    elevation: 3500,
    group: 'severe',
  },
  // ---------------------------------------------- ensemble spread (AIGEFS)
  // `_stdDev` companions to the `_unweightedMean` fields — verified live
  // 2026-08-04 (GetCapabilities layer names + real 200-PNG GetMaps with
  // these palettes). Low spread renders transparent (belowmincolor) so
  // high-confidence areas declutter; distinct palettes keep spread
  // visually unmistakable from the mean fields.
  mslp_spread: {
    id: 'mslp_spread',
    label: 'MSLP spread',
    short: 'MSLP SPREAD',
    sub: 'Ensemble std dev of MSLP · hPa',
    unit: 'hPa',
    // Stored in Pa (100–800 Pa ≈ 1–8 hPa of member disagreement).
    range: [100, 800],
    palette: 'seq-BuPu',
    defaultOpacity: 0.6,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    group: 'spread',
  },
  precip_spread: {
    id: 'precip_spread',
    label: 'Precip spread',
    short: 'PRECIP SPREAD',
    sub: 'Ensemble std dev of 6-h precip · mm',
    unit: 'mm',
    range: [0.5, 15],
    palette: 'psu-inferno',
    defaultOpacity: 0.65,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    group: 'spread',
  },
  temp_spread: {
    id: 'temp_spread',
    label: '2m temp spread',
    short: '2M TEMP SPREAD',
    sub: 'Ensemble std dev of 2m temperature · K',
    unit: 'K',
    range: [0.5, 6],
    palette: 'psu-magma',
    defaultOpacity: 0.6,
    belowMinTransparent: true,
    aboveMaxTransparent: false,
    reflectivity: false,
    elevation: 2,
    group: 'spread',
  },
};

/**
 * TDS ncWMS layer names per model × field — every entry verified present in
 * the live GetCapabilities 2026-08-04. Partial per model: a missing key
 * means the model does not serve that field (see MODEL_FIELDS).
 *
 * RAP notes (verified): MSLP is `MSLP_MAPS_System_Reduction_msl` (it has no
 * Pressure_reduced_to_MSL_msl); ML CAPE/CIN (elevation 4500) do NOT exist —
 * RAP carries SB (surface) and MU (elevation 12750) only. RAP 1-h precip has
 * no f00 frame (accumulation starts f01) — frame 0 400s upstream and the
 * client shows the honest frame-unavailable chip.
 */
export const LAYER_NAMES: Record<ModelId, Partial<Record<FieldId, string>>> = {
  hrrr: {
    refc: 'Composite_reflectivity_entire_atmosphere',
    mslp: 'Pressure_reduced_to_MSL_msl',
    precip: 'Total_precipitation_surface_1_Hour_Accumulation',
    temp: 'Temperature_height_above_ground',
    sbcape: 'Convective_available_potential_energy_surface',
    mlcape: 'Convective_available_potential_energy_pressure_difference_layer',
    mucape: 'Convective_available_potential_energy_pressure_difference_layer',
    sbcin: 'Convective_inhibition_surface',
    mlcin: 'Convective_inhibition_pressure_difference_layer',
    srh1: 'Storm_relative_helicity_height_above_ground_layer',
    srh3: 'Storm_relative_helicity_height_above_ground_layer',
    uhmax: 'Hourly_Maximum_of_Updraft_Helicity_height_above_ground_layer_Mixed_intervals_Maximum',
  },
  rap: {
    refc: 'Composite_reflectivity_entire_atmosphere',
    mslp: 'MSLP_MAPS_System_Reduction_msl',
    precip: 'Total_precipitation_surface_1_Hour_Accumulation',
    temp: 'Temperature_height_above_ground',
    sbcape: 'Convective_available_potential_energy_surface',
    mucape: 'Convective_available_potential_energy_pressure_difference_layer',
    sbcin: 'Convective_inhibition_surface',
    srh1: 'Storm_relative_helicity_height_above_ground_layer',
    srh3: 'Storm_relative_helicity_height_above_ground_layer',
  },
  gfs: {
    refc: 'Composite_reflectivity_entire_atmosphere',
    mslp: 'Pressure_reduced_to_MSL_msl',
    precip: 'Precipitation_rate_surface',
    temp: 'Temperature_height_above_ground',
    sbcape: 'Convective_available_potential_energy_surface',
    sbcin: 'Convective_inhibition_surface',
    srh3: 'Storm_relative_helicity_height_above_ground_layer',
  },
  nam: {
    refc: 'Composite_reflectivity_entire_atmosphere_single_layer',
    mslp: 'Pressure_reduced_to_MSL_msl',
    precip: 'Total_precipitation_surface_3_Hour_Accumulation',
    temp: 'Temperature_height_above_ground',
  },
  // AIGEFS (v11 Wave 2B, verified live 2026-08-04): ensemble statistics
  // only — no reflectivity and no severe diagnostics, so refc/CAPE/CIN/SRH/
  // UH are absent and the picker hides them. Precip is a 6-hour
  // accumulation whose first valid time is f+06h — f00 400s upstream and
  // the client shows the honest frame-unavailable chip (same as RAP f00).
  aigefs: {
    mslp: 'Pressure_reduced_to_MSL_msl_unweightedMean',
    precip: 'Total_precipitation_surface_6_Hour_Accumulation_unweightedMean',
    temp: 'Temperature_height_above_ground_unweightedMean',
    mslp_spread: 'Pressure_reduced_to_MSL_msl_stdDev',
    precip_spread: 'Total_precipitation_surface_6_Hour_Accumulation_stdDev',
    temp_spread: 'Temperature_height_above_ground_stdDev',
  },
};

/**
 * Fields each model actually serves (derived from LAYER_NAMES; this is the
 * single source of truth for picker filtering, deep-link validation, and the
 * COMPARE chip row). Order follows FIELD_IDS.
 */
export const MODEL_FIELDS: Record<ModelId, readonly FieldId[]> = {
  hrrr: FIELD_IDS.filter((f) => LAYER_NAMES.hrrr[f] != null),
  rap: FIELD_IDS.filter((f) => LAYER_NAMES.rap[f] != null),
  gfs: FIELD_IDS.filter((f) => LAYER_NAMES.gfs[f] != null),
  nam: FIELD_IDS.filter((f) => LAYER_NAMES.nam[f] != null),
  aigefs: FIELD_IDS.filter((f) => LAYER_NAMES.aigefs[f] != null),
};

/** Fields the model serves, in picker order (dynamics first, then severe). */
export function fieldsForModel(model: ModelId): readonly FieldId[] {
  return MODEL_FIELDS[model];
}

/** True when the model serves the field (registry-driven availability). */
export function modelServesField(model: ModelId, field: FieldId): boolean {
  return LAYER_NAMES[model][field] != null;
}

/** Field IDs in picker order for a group. */
export function fieldsInGroup(group: FieldGroup): readonly FieldId[] {
  return FIELD_IDS.filter((f) => FIELDS[f].group === group);
}

/** GFS precip is a rate — its colorscalerange tops out at 10, not 25. The
 * 0.5 floor is shared (see FIELDS.precip.range). */
export function fieldRange(model: ModelId, field: FieldId): readonly [number, number] {
  if (field === 'precip' && model === 'gfs') return [0.5, 10];
  return FIELDS[field].range;
}

/** ncWMS2 style token for a field (`styles=default-scalar/{palette}`). */
export function wmsStyle(field: FieldId): string {
  return `default-scalar/${FIELDS[field].palette}`;
}

export function layerName(model: ModelId, field: FieldId): string {
  const name = LAYER_NAMES[model][field];
  if (name == null) throw new Error(`model ${model} does not serve field ${field}`);
  return name;
}

/**
 * MapLibre image-source corner lngLats for the CONUS GetMap bbox
 * (-13891545.4,2733050.4,-7347086.4,6446275.4 in EPSG:3857), top-left first.
 * The EPSG:3857 request is Mercator-native so this corner mapping is exact.
 */
export const MODEL_IMAGE_CORNERS: [[number, number], [number, number], [number, number], [number, number]] = [
  [-125, 50],
  [-66, 50],
  [-66, 24],
  [-125, 24],
];

export interface ModelSelection {
  model: ModelId;
  field: FieldId;
}

export const DEFAULT_MODEL: ModelSelection = { model: 'hrrr', field: 'refc' };

// ------------------------------------------------------------ frame math

/** WMS time strings must be full ISO with milliseconds (.000Z). */
export function toWmsTime(date: Date): string {
  return date.toISOString(); // Date#toISOString already emits .sssZ
}

/**
 * Valid times for one model run: run + 0..(frameCount-1) steps of
 * frameStepHours. HRRR 14Z run → 14Z..08Z(+1d); GFS/NAM 12Z → 12Z..12Z(+2d).
 */
export function frameTimes(model: ModelId, runMs: number): Date[] {
  const spec = MODELS[model];
  const stepMs = spec.frameStepHours * 3_600_000;
  const out: Date[] = [];
  for (let i = 0; i < spec.frameCount; i++) {
    out.push(new Date(runMs + i * stepMs));
  }
  return out;
}

/** Forecast hour for a frame index ("f06" for the transport label). */
export function forecastHour(model: ModelId, index: number): number {
  return index * MODELS[model].frameStepHours;
}

// ------------------------------------------------------------ run tokens

/** Run token shape: "20260803_1500" (extracted from the GRIB file name). */
export const RUN_TOKEN_RE = /^\d{8}_\d{4}$/;

const RUN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "20260803_1500" → "03 Aug 15Z" (UTC). Returns the raw token if malformed. */
export function formatRunToken(token: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})$/.exec(token);
  if (!m) return token;
  return `${m[3]} ${RUN_MONTHS[Number(m[2]) - 1]} ${m[4]}Z`;
}

/** "20260803_1500" → ms epoch (UTC). Null when malformed. */
export function runTokenToMs(token: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})$/.exec(token);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

// -------------------------------------------------- client proxy URL builders

/** Proxied WMS GetMap PNG for one frame (MapLibre image source). `run` pins
 * the request to a specific run (token); omit for the latest run. */
export function modelFrameUrl(sel: ModelSelection, timeIso: string, run?: string | null): string {
  const p = new URLSearchParams({ model: sel.model, field: sel.field, time: timeIso });
  if (run && RUN_TOKEN_RE.test(run)) p.set('run', run);
  return `/api/model-frame?${p.toString()}`;
}

/** Proxied WMS GetLegendGraphic PNG for a field's color ramp. */
export function modelLegendUrl(sel: ModelSelection): string {
  const p = new URLSearchParams({ model: sel.model, field: sel.field });
  return `/api/model-legend?${p.toString()}`;
}

// ------------------------------------------------------ URL param round-trip

export function serializeModel(sel: ModelSelection): string {
  return `${sel.model}:${sel.field}`;
}

/** Parse `model=hrrr:refc`. Null when malformed, unknown, or a combo the
 * model does not serve (e.g. `gfs:uhmax`) — registry-driven validation so a
 * deep link can never select a dead field. */
export function parseModel(v: string | null | undefined): ModelSelection | null {
  if (!v) return null;
  const parts = v.trim().toLowerCase().split(':');
  if (parts.length !== 2) return null;
  const [m, f] = parts;
  if (!(MODEL_IDS as readonly string[]).includes(m)) return null;
  if (!(FIELD_IDS as readonly string[]).includes(f)) return null;
  const sel = { model: m as ModelId, field: f as FieldId };
  if (!modelServesField(sel.model, sel.field)) return null;
  return sel;
}
