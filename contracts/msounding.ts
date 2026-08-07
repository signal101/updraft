// Shared types for the Updraft model point-soundings data plane (v11 Wave
// 1D). A model sounding is extracted from gridded NCEP model data via the
// UCAR THREDDS ncWMS2 server: GetVerticalProfile over the full isobaric
// range for each field + GetTimeseries/GetVerticalProfile for the 2 m /
// 10 m / MSL / surface-pressure supplements. Frontend and backend both
// import from here.
//
// Unified units (the server converts from the upstream K / Pa / m/s):
//   p in hPa, h in geopotential metres (gpm), t/td in °C, u/v in knots
//   (+east/+north), mslp/psfc in hPa.
// Nulls are common (e.g. an isobaric level below the terrain, or a field
// the model does not carry) — consumers must guard.

/** One isobaric level of a model point sounding. */
export interface ModelSoundingLevel {
  /** Pressure, hPa. */
  p: number;
  /** Geopotential height, gpm. Null when the model omits it at this level. */
  h: number | null;
  /** Temperature, °C. Null below terrain. */
  t: number | null;
  /** Dewpoint, °C (explicit dewpoint field, or derived from RH). */
  td: number | null;
  /** u wind (+east), knots. */
  u: number | null;
  /** v wind (+north), knots. */
  v: number | null;
}

/** Near-surface supplements (2 m / 10 m / sea level / ground). */
export interface ModelSoundingSurface {
  /** 2 m temperature, °C. */
  t2m: number | null;
  /** 2 m dewpoint, °C (explicit field, or derived from 2 m RH + T2m). */
  td2m: number | null;
  /** 10 m u wind (+east), knots. */
  u10: number | null;
  /** 10 m v wind (+north), knots. */
  v10: number | null;
  /** Mean sea-level pressure, hPa. */
  mslp: number | null;
  /** Surface (ground) pressure, hPa — anchors the synthetic 2 m level. */
  psfc: number | null;
}

export interface ModelSoundingOk {
  ok: true;
  /** Model id (hrrr | rap | gfs | nam). */
  model: string;
  /** Run token ("20260804_1200") the profile was extracted from. */
  run: string;
  /** Run init time, ISO UTC. */
  runAt: string;
  /** Forecast hour of the profile (0 = analysis). */
  fh: number;
  /** Profile valid time (run + fh), ISO UTC. */
  validAt: string;
  /** Requested point. */
  lat: number;
  lon: number;
  /** Actual grid point sampled (nearest model grid cell). */
  gridLat: number | null;
  gridLon: number | null;
  /** Isobaric levels, sorted by descending pressure. */
  levels: ModelSoundingLevel[];
  surface: ModelSoundingSurface;
  /** Count of levels carrying a valid temperature (profile depth). */
  levelsCount: number;
  /** True when the model's isobaric grid is too coarse for parcel work
   * (HRRR serves 5 levels) — the client shows the honesty chip. */
  coarse: boolean;
  /** True when served from the last-good fallback (upstream failure). */
  stale: boolean;
  /** ISO of the upstream fetch that produced this payload. */
  fetchedAt: string;
}

export interface ModelSoundingErr {
  ok: false;
  reason: string;
}

/** The connector never throws — failures come back structured. */
export type ModelSoundingResponse = ModelSoundingOk | ModelSoundingErr;
