// Shared types for the Updraft observed-soundings data plane (IEM raob.py).
// Frontend and backend both import from here. Nulls are common at sounding
// bounds (e.g. the 1000 hPa level below ground) — every thermodynamic field
// is nullable and consumers must guard.

/** One mandatory/significant level of a raw radiosonde profile. */
export interface RaobProfileLevel {
  pres: number; // hPa
  hght: number | null; // geopotential height, m
  tmpc: number | null; // °C
  dwpc: number | null; // °C
  drct: number | null; // wind direction, deg FROM
  sknt: number | null; // wind speed, knots
}

/** A single observed sounding (one station, one valid time). */
export interface RaobProfile {
  station: string; // 4-char id, e.g. "KOUN"
  valid: string; // ISO UTC, e.g. "2026-08-03T00:00:00Z"
  profile: RaobProfileLevel[];
}

/** Static station metadata for the picker. */
export interface RaobStationMeta {
  id: string; // 4-char IEM id
  name: string; // e.g. "Norman"
  state: string; // 2-letter state/territory code
  lat: number;
  lon: number;
}

export interface RaobSoundingResponse {
  profile: RaobProfile;
  stationMeta: RaobStationMeta;
  fetchedAt: string; // ISO of the upstream fetch that produced this payload
  stale: boolean; // true when served from the last-good fallback
}

/** Lightweight station row for the picker (raob.stations). */
export interface RaobStationListResponse {
  stations: RaobStationMeta[];
}

/**
 * Recent sounding-cycle inventory for one station (raob.times): the 00/12Z
 * cycles among the last ~5 days that are confirmed to HAVE a real profile
 * upstream, descending. Probed live against IEM raob.py (its empty-profiles
 * response is a clean "no launch" signal) — a cycle is only listed after a
 * successful fetch, never assumed.
 */
export interface RaobTimesResponse {
  station: string;
  stationMeta: RaobStationMeta;
  times: string[]; // ISO UTC, descending, e.g. "2026-08-03T00:00:00Z"
  fetchedAt: string; // ISO of the probe pass that produced this list
}
