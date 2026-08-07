// Shared types for the Updraft weather data plane.
// Mirrors design/api-contract.md exactly — frontend and backend both import
// from here. Upstream fields beyond those listed pass through untyped.

export type SourceId = 'probsevere' | 'nws-alerts' | 'spc-outlook' | 'spc-watch';

export type SourceState = 'ok' | 'degraded' | 'down';

export interface SourceHealth {
  id: SourceId;
  label: string;
  state: SourceState;
  lastOk: string | null; // ISO of last successful upstream fetch
  latencyMs: number | null; // last fetch duration
  cadenceSec: number; // expected upstream cadence
  detail?: string; // short plain-language note when not ok
}

export interface WeatherHealth {
  serverTime: string; // ISO
  sources: SourceHealth[];
}

// --- ProbSevere (MRMS) ---
// NOTE: all ProbSevere values are JSON STRINGS (may be "N/A") — parseFloat
// with guards on the frontend.
export interface ProbSevereProperties {
  ID?: string;
  ProbTor?: string;
  ProbSevere?: string;
  ProbHail?: string;
  ProbWind?: string;
  MESH?: string;
  VIL?: string;
  MLCAPE?: string;
  EBSHEAR?: string;
  SRH01?: string;
  LINE01?: string;
  LINE02?: string;
  LINE03?: string;
  [k: string]: unknown;
}

export interface ProbSevereFeature {
  geometry: unknown;
  properties: ProbSevereProperties;
  [k: string]: unknown;
}

export interface ProbSevereResponse {
  issuedAt: string; // parsed from filename, ISO (UTC)
  fetchedAt: string;
  stale: boolean;
  geojson: {
    type: 'FeatureCollection';
    features: ProbSevereFeature[];
    [k: string]: unknown;
  };
}

// --- NWS alerts ---
export const ALERT_EVENTS = [
  'Tornado Warning',
  'Severe Thunderstorm Warning',
  'Tornado Watch',
  'Severe Thunderstorm Watch',
] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

/** Lat/lon for point-scoped alert queries (NWS /alerts/active?point=). */
export interface AlertPoint {
  lat: number;
  lon: number;
}

export interface AlertProperties {
  id: string;
  event: string;
  severity?: string;
  certainty?: string;
  urgency?: string;
  headline?: string;
  description?: string;
  instruction?: string;
  effective?: string;
  expires?: string;
  senderName?: string;
  geocode?: { UGC?: string[] };
  affectedZones?: string[];
  /** Server-side marker: geometry was synthesized from UGC zone polygons
   * (IEM) because the alert itself was zone-based (geometry:null). */
  zoneJoined?: boolean;
  [k: string]: unknown;
}

export interface AlertFeature {
  geometry: unknown; // may be null for zone-based products
  properties: AlertProperties;
  [k: string]: unknown;
}

export interface AlertsResponse {
  fetchedAt: string;
  stale: boolean;
  features: AlertFeature[];
}

// --- Curated national WARNING feed (weather.warnings) ---
// One national /alerts/active query (no event param) filtered to severe
// warning products, then zone-based (geometry:null) entries are joined to
// IEM UGC zone polygons server-side where possible. The list itself is never
// dropped when the zone join fails — unmatched entries just keep
// geometry:null.
export const WARNING_EVENTS = [
  'Tornado Warning',
  'Severe Thunderstorm Warning',
  'Flash Flood Warning',
  'Special Marine Warning',
  'Snow Squall Warning',
  'Extreme Wind Warning',
  'Dust Storm Warning',
  'Blizzard Warning',
  'Ice Storm Warning',
  'Hurricane Warning',
  'Tropical Storm Warning',
] as const;
export type WarningEvent = (typeof WARNING_EVENTS)[number];

export interface WarningsResponse {
  fetchedAt: string;
  stale: boolean;
  features: AlertFeature[];
  /** How many features had zone-joined geometry synthesized from UGC codes. */
  zoneJoined: number;
}

// --- SPC Mesoscale Discussions (weather.spcMcd, IEM spc_mcd proxy) ---
// An empty FeatureCollection is a VALID state (most of the time there are no
// active MCDs).
export interface SpcMcdProperties {
  num?: number;
  year?: number;
  concerning?: string;
  watch_confidence?: number | null;
  [k: string]: unknown;
}

/** IEM sps.geojson feature properties (verified 2026-08-07): the polygon
 * plus href (full text via the CORS-open nwstext API), wfo, issue/expire and
 * the max_hail_size / max_wind_gust convenience attributes. */
export interface SpsProperties {
  wfo?: string;
  href?: string;
  issue?: string;
  expire?: string;
  max_hail_size?: string | number;
  max_wind_gust?: string | number;
  [k: string]: unknown;
}

export interface SpsResponse {
  fetchedAt: string;
  stale: boolean;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties: SpsProperties;
      geometry: unknown;
    }>;
    [k: string]: unknown;
  };
}

export interface SpcMcdResponse {
  fetchedAt: string;
  stale: boolean;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties: SpcMcdProperties;
      geometry: unknown;
    }>;
    [k: string]: unknown;
  };
}

// --- IEM Local Storm Reports (weather.lsr / GET /api/lsr) ---
// IEM lsr.geojson?hours=24 — verified 2026-08: ~255 features with these
// properties. `type` is a single letter (T=tornado, G=wind, H=hail,
// F/R=flood/rain, anything else=other); `valid` is an ISO-Z timestamp.
export interface LsrProperties {
  valid?: string;
  type?: string;
  typetext?: string;
  magnitude?: number | string;
  magf?: string;
  unit?: string;
  qualifier?: string;
  city?: string;
  county?: string;
  state?: string;
  source?: string;
  wfo?: string;
  remark?: string;
  lat?: number;
  lon?: number;
  [k: string]: unknown;
}

export interface LsrResponse {
  fetchedAt: string;
  stale: boolean;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties: LsrProperties;
      geometry: unknown;
    }>;
    [k: string]: unknown;
  };
}

// --- RealEarth satellite times (SSEC/CIMSS) ---
// Normalized server response for GET /api/sat/times?product=… and the
// satellite.times tRPC query. Frames are the most recent ~24 scans.
export interface SatTimesFrame {
  /** YYYYMMDDHHMMSS — feeds the timestamped tile path. */
  stamp: string;
  /** "HH:MM UTC" transport label. */
  label: string;
}

export type SatTimesResponse =
  | {
      ok: true;
      product: string;
      fetchedAt: string;
      /** True when served from last-good after an upstream failure. */
      stale: boolean;
      frames: SatTimesFrame[];
    }
  | { ok: false; product: string; reason: string };

// --- SPC outlook ---
export const OUTLOOK_TYPES = ['torn', 'wind', 'hail', 'cat'] as const;
export type OutlookType = (typeof OUTLOOK_TYPES)[number];
export const OUTLOOK_DAYS = [1, 2, 3] as const;
export type OutlookDay = (typeof OUTLOOK_DAYS)[number];

export interface SpcOutlookProperties {
  DN?: number;
  LABEL?: string;
  LABEL2?: string;
  stroke?: string;
  fill?: string;
  ISSUE?: string;
  VALID?: string;
  [k: string]: unknown;
}

export interface SpcOutlookResponse {
  fetchedAt: string;
  stale: boolean;
  issue?: string;
  valid?: string;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      geometry: unknown;
      properties: SpcOutlookProperties;
      [k: string]: unknown;
    }>;
    [k: string]: unknown;
  };
}

// --- SPC watches (RSS) ---
export type WatchKind = 'tornado' | 'severe' | 'other';

export interface SpcWatch {
  title: string;
  link: string;
  pubDate?: string;
  kind: WatchKind;
}

export interface SpcWatchesResponse {
  fetchedAt: string;
  stale: boolean;
  watches: SpcWatch[];
}

// --- SPC watch GEOMETRY (ActiveWW.kmz parallelograms) ---
export interface SpcWatchGeometryProperties {
  /** 'Tornado Watch' | 'Severe Thunderstorm Watch' */
  event: string;
  /** Watch number, e.g. 501. */
  wwnum: number | null;
  url: string;
  /** ISO expiry parsed from the index feed's "Active Till YYYYMMDD/HHMM UTC"
   * stamp (NetworkLink format, verified 2026-08); null when absent. */
  expires?: string | null;
  [k: string]: unknown;
}

export interface SpcWatchGeometryResponse {
  fetchedAt: string;
  stale: boolean;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties: SpcWatchGeometryProperties;
      geometry: unknown;
    }>;
  };
}

// --- NEXRAD site network (IEM network.php?network=NEXRAD) ---
// WSR-88D site registry with lon/lat + sname/wfo — drives the RADAR-mode
// site coverage rings and the press-and-hold nearest-site snap. Changes
// extremely rarely (server cache: 24 h TTL, 7-day last-good).
export interface NexradNetworkProperties {
  /** Station id from IEM (3- or 4-letter, e.g. "TLX" / "KTLX"). */
  sid?: string;
  id?: string;
  /** Human-readable site name (e.g. "Oklahoma City"). */
  sname?: string;
  /** Issuing WFO id. */
  wfo?: string;
  [k: string]: unknown;
}

export interface NexradNetworkResponse {
  fetchedAt: string;
  stale: boolean;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties: NexradNetworkProperties;
      geometry: unknown;
    }>;
    [k: string]: unknown;
  };
}
