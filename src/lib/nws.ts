// Browser-direct NWS client (api-contract.md §Browser-direct).
// - https://api.weather.gov/points/{lat},{lon}  (UA header required; cache 1h)
// - GET {forecast} / {forecastHourly} URLs from the points response (cache 1h)
// - 404 on points = "outside coverage" state, NOT an error.
// Cache: 1h in-memory + localStorage `updraft:nws:v1`.

const UA = '(updraft, contact@updraft.app)';
const CACHE_KEY = 'updraft:nws:v1';
const TTL_MS = 60 * 60 * 1000; // 1h

export class OutsideCoverageError extends Error {
  constructor(message = 'Location is outside NWS coverage (US only)') {
    super(message);
    this.name = 'OutsideCoverageError';
  }
}

export interface NwsPeriod {
  number: number;
  name: string;
  startTime: string;
  endTime: string;
  isDaytime: boolean;
  temperature: number;
  temperatureUnit: string;
  probabilityOfPrecipitation?: { unitCode: string; value: number | null };
  dewpoint?: { unitCode: string; value: number | null };
  relativeHumidity?: { unitCode: string; value: number | null };
  windSpeed: string;
  windDirection: string;
  windGust?: string | null;
  icon: string;
  shortForecast: string;
  detailedForecast?: string;
}

export interface NwsForecast {
  updated: string;
  periods: NwsPeriod[];
}

export interface NwsRelativeLocation {
  city: string;
  state: string;
  distanceKm?: number;
}

export interface NwsPointData {
  forecastUrl: string;
  forecastHourlyUrl: string;
  observationStationsUrl?: string;
  relativeLocation: NwsRelativeLocation | null;
  gridId: string;
  gridX: number;
  gridY: number;
  timeZone?: string;
}

export interface NwsPointForecast {
  point: NwsPointData;
  forecast: NwsForecast | null;
  hourly: NwsForecast | null;
  fetchedAt: string; // ISO — drives FreshnessChip
  forecastFetchedAt: string | null;
  hourlyFetchedAt: string | null;
}

// ---------------------------------------------------------------- cache

interface CacheEntry<T> {
  at: number;
  data: T;
}

const memCache = new Map<string, CacheEntry<unknown>>();

function readStore(): Record<string, CacheEntry<unknown>> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Record<string, CacheEntry<unknown>>;
  } catch {
    return {};
  }
}

function cacheGet<T>(key: string): T | null {
  const mem = memCache.get(key);
  if (mem && Date.now() - mem.at < TTL_MS) return mem.data as T;
  const store = readStore();
  const entry = store[key];
  if (entry && Date.now() - entry.at < TTL_MS) {
    memCache.set(key, entry);
    return entry.data as T;
  }
  return null;
}

function cacheSet<T>(key: string, data: T): void {
  const entry: CacheEntry<T> = { at: Date.now(), data };
  memCache.set(key, entry as CacheEntry<unknown>);
  try {
    const store = readStore();
    store[key] = entry as CacheEntry<unknown>;
    // keep the store bounded — drop expired entries on write
    for (const k of Object.keys(store)) {
      if (Date.now() - store[k].at > TTL_MS) delete store[k];
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(store));
  } catch {
    /* storage full/blocked — memory cache still works */
  }
}

// ---------------------------------------------------------------- fetch

async function nwsFetch(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/geo+json, application/json' },
      signal: controller.signal,
    });
    if (res.status === 404) throw new OutsideCoverageError();
    if (!res.ok) throw new Error(`NWS request failed: ${res.status} ${url}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

const coordKey = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;

export async function getPoints(lat: number, lon: number): Promise<NwsPointData> {
  const key = `points:${coordKey(lat, lon)}`;
  const cached = cacheGet<NwsPointData>(key);
  if (cached) return cached;
  const res = await nwsFetch(`https://api.weather.gov/points/${coordKey(lat, lon)}`);
  const json = await res.json();
  const p = json.properties ?? {};
  const rel = p.relativeLocation?.properties;
  const data: NwsPointData = {
    forecastUrl: p.forecast,
    forecastHourlyUrl: p.forecastHourly,
    observationStationsUrl: p.observationStations,

    relativeLocation: rel
      ? { city: rel.city, state: rel.state, distanceKm: rel.distance?.value != null ? rel.distance.value / 1000 : undefined }
      : null,
    gridId: p.gridId ?? '',
    gridX: p.gridX ?? 0,
    gridY: p.gridY ?? 0,
    timeZone: p.timeZone,
  };
  cacheSet(key, data);
  return data;
}

export async function getForecast(url: string): Promise<NwsForecast> {
  const key = `fc:${url}`;
  const cached = cacheGet<NwsForecast>(key);
  if (cached) return cached;
  const res = await nwsFetch(url);
  const json = await res.json();
  const data: NwsForecast = {
    updated: json.properties?.updated ?? new Date().toISOString(),
    periods: json.properties?.periods ?? [],
  };
  cacheSet(key, data);
  return data;
}

/** Points + daily + hourly forecast in one call. Outside coverage → throws OutsideCoverageError. */
export async function getPointForecast(lat: number, lon: number): Promise<NwsPointForecast> {
  const point = await getPoints(lat, lon);
  const [forecast, hourly] = await Promise.all([
    getForecast(point.forecastUrl).catch(() => null),
    getForecast(point.forecastHourlyUrl).catch(() => null),
  ]);
  return {
    point,
    forecast,
    hourly,
    fetchedAt: new Date().toISOString(),
    forecastFetchedAt: forecast?.updated ?? null,
    hourlyFetchedAt: hourly?.updated ?? null,
  };
}

// ------------------------------------------------- current observations (C4)
// Nearest-station latest observation, browser-direct:
//   points → observationStations → first station → {station}/observations/latest
// Values are WMO {value, unitCode} objects; `value: null` is common (sensor
// gaps) and must parse to null, never NaN. Cached per point for 5 minutes
// (memory only — obs are short-lived, the 1h forecast store would lie).

export interface NwsObservation {
  stationId: string;
  name: string;
  timestamp: string | null;
  temperatureC: number | null;
  temperatureF: number | null;
  dewpointC: number | null;
  dewpointF: number | null;
  windDirectionDeg: number | null;
  windSpeedKmh: number | null;
  windSpeedMph: number | null;
  gustKmh: number | null;
  gustMph: number | null;
  pressurePa: number | null;
  pressureMb: number | null;
  humidityPct: number | null;
  textDescription: string | null;
}

interface WmoQuantity {
  value: number | null;
  unitCode?: string;
}

/** Null-safe WMO {value, unitCode} read. Non-finite/missing → null. */
function wmo(q: unknown): { value: number | null; unit: string } {
  if (typeof q !== 'object' || q === null) return { value: null, unit: '' };
  const { value, unitCode } = q as WmoQuantity;
  const unit = typeof unitCode === 'string' ? unitCode : '';
  return { value: typeof value === 'number' && Number.isFinite(value) ? value : null, unit };
}

const cToF = (c: number) => (c * 9) / 5 + 32;
const fToC = (f: number) => ((f - 32) * 5) / 9;
const KMH_TO_MPH = 0.621371;

/** Any temperature quantity → {C, F} (null-safe). */
function asTemp(q: unknown): { c: number | null; f: number | null } {
  const { value, unit } = wmo(q);
  if (value == null) return { c: null, f: null };
  if (unit.includes('degF')) return { c: fToC(value), f: value };
  if (unit.includes('degC') || unit === '') return { c: value, f: cToF(value) };
  return { c: null, f: null };
}

/** Any wind-speed quantity → {kmh, mph} (null-safe). */
function asSpeed(q: unknown): { kmh: number | null; mph: number | null } {
  const { value, unit } = wmo(q);
  if (value == null) return { kmh: null, mph: null };
  let kmh: number;
  if (unit.includes('m_s-1')) kmh = value * 3.6;
  else if (unit.includes('mi_h-1')) kmh = value / KMH_TO_MPH;
  else if (unit.includes('km_h-1') || unit === '') kmh = value;
  else return { kmh: null, mph: null };
  return { kmh, mph: kmh * KMH_TO_MPH };
}

/** Any pressure quantity → Pa (null-safe). */
function asPressurePa(q: unknown): number | null {
  const { value, unit } = wmo(q);
  if (value == null) return null;
  if (unit.includes('hPa') || unit.includes('mb')) return value * 100;
  return value; // wmoUnit:Pa (and bare values) are already Pa
}

/**
 * Parse a `/observations/latest` GeoJSON feature. Returns null when the
 * payload has no usable properties object.
 */
export function parseObservation(json: unknown): NwsObservation | null {
  if (typeof json !== 'object' || json === null) return null;
  const props = (json as { properties?: unknown }).properties;
  if (typeof props !== 'object' || props === null) return null;
  const p = props as Record<string, unknown>;

  const stationUrl = typeof p.station === 'string' ? p.station : '';
  const stationId = stationUrl.split('/').filter(Boolean).pop() ?? '';
  const temp = asTemp(p.temperature);
  const dew = asTemp(p.dewpoint);
  const wind = asSpeed(p.windSpeed);
  const gust = asSpeed(p.windGust);
  const pressurePa = asPressurePa(p.barometricPressure ?? p.seaLevelPressure);

  return {
    stationId,
    name: typeof p.stationName === 'string' ? p.stationName : stationId,
    timestamp: typeof p.timestamp === 'string' ? p.timestamp : null,
    temperatureC: temp.c,
    temperatureF: temp.f,
    dewpointC: dew.c,
    dewpointF: dew.f,
    windDirectionDeg: wmo(p.windDirection).value,
    windSpeedKmh: wind.kmh,
    windSpeedMph: wind.mph,
    gustKmh: gust.kmh,
    gustMph: gust.mph,
    pressurePa,
    pressureMb: pressurePa != null ? pressurePa / 100 : null,
    humidityPct: wmo(p.relativeHumidity).value,
    textDescription: typeof p.textDescription === 'string' && p.textDescription ? p.textDescription : null,
  };
}

// 5-minute in-memory cache keyed by point (obs cadence, separate from the
// 1h forecast store above).
const OBS_TTL_MS = 5 * 60 * 1000;
const obsCache = new Map<string, CacheEntry<NwsObservation>>();

interface StationFeature {
  id?: string;
  properties?: { stationIdentifier?: string; name?: string };
}

/**
 * Latest observation from the nearest NWS station to (lat, lon).
 * Throws OutsideCoverageError outside the US; other failures propagate so
 * callers can fall back to forecast-derived values.
 */
export async function getLatestObservation(lat: number, lon: number): Promise<NwsObservation> {
  const key = `obs:${coordKey(lat, lon)}`;
  const cached = obsCache.get(key);
  if (cached && Date.now() - cached.at < OBS_TTL_MS) return cached.data;

  const point = await getPoints(lat, lon);
  if (!point.observationStationsUrl) throw new Error('NWS points response has no observationStations URL');
  const stationsRes = await nwsFetch(point.observationStationsUrl);
  const stationsJson = await stationsRes.json();
  const station: StationFeature | undefined = stationsJson?.features?.[0];
  const stationUrl = typeof station?.id === 'string' ? station.id : null;
  if (!stationUrl) throw new Error('No observation stations near this point');

  const obsRes = await nwsFetch(`${stationUrl}/observations/latest`);
  const obsJson = await obsRes.json();
  const parsed = parseObservation(obsJson);
  if (!parsed) throw new Error('Observation payload had no properties');
  // Prefer the station-list display name + identifier over the obs payload's
  // (the obs payload's `station` is authoritative for the id).
  const data: NwsObservation = {
    ...parsed,
    stationId: parsed.stationId || station?.properties?.stationIdentifier || stationUrl.split('/').pop() || '',
    name: station?.properties?.name ?? parsed.name,
  };
  obsCache.set(key, { at: Date.now(), data });
  return data;
}

// ------------------------------------------------- 7-day pairing (C4)
// NWS daily periods alternate day/night ("Today", "Tonight", "Tuesday",
// "Tuesday Night", …). Pair each daytime period with the following night to
// build hi/lo days; handles the common "starts with Tonight" case (a leading
// night period becomes a lo-only first entry).

export interface NwsDailyDay {
  /** Display name from the daytime period ("Tuesday") or night ("Tonight"). */
  name: string;
  /** The daytime period, when one exists (drives glyph + short forecast). */
  day: NwsPeriod | null;
  hi: number | null;
  lo: number | null;
  precipPct: number | null;
}

function tempF(p: NwsPeriod): number {
  return p.temperatureUnit === 'C' ? cToF(p.temperature) : p.temperature;
}

export function pairDailyPeriods(periods: NwsPeriod[]): NwsDailyDay[] {
  const days: NwsDailyDay[] = [];
  let open: NwsDailyDay | null = null;
  for (const p of periods) {
    if (p.isDaytime) {
      open = {
        name: p.name,
        day: p,
        hi: tempF(p),
        lo: null,
        precipPct: p.probabilityOfPrecipitation?.value ?? null,
      };
      days.push(open);
    } else if (open) {
      open.lo = tempF(p);
      open = null;
    } else {
      // Leading night ("Tonight") — lo-only entry.
      days.push({ name: p.name, day: null, hi: null, lo: tempF(p), precipPct: p.probabilityOfPrecipitation?.value ?? null });
    }
  }
  return days;
}

/** "Monday" → "MON", "Tonight" → "TON", "Monday Night" → "MON". */
export function dayAbbrev(name: string): string {
  const first = name.replace(/\s+night$/i, '').trim();
  return (first.slice(0, 3) || '—').toUpperCase();
}

const WEEKDAY_ABBR = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

/**
 * 7-day strip card label (v10.6). NEVER slice the NWS period name — the
 * first period is named "This Afternoon", which sliced to "THI".
 * Rules: a leading night-only entry → "TONIGHT"; the first card → "TODAY";
 * every other card → weekday derived from the daytime period's startTime
 * (local date), falling back to the name-based abbrev only when the
 * startTime is unusable.
 */
export function dayLabel(d: NwsDailyDay, index: number): string {
  if (d.day == null) {
    // Night-only entry (the "starts with Tonight" case) — only ever first.
    return index === 0 ? 'TONIGHT' : dayAbbrev(d.name);
  }
  if (index === 0) return 'TODAY';
  const ms = Date.parse(d.day.startTime);
  if (Number.isFinite(ms)) return WEEKDAY_ABBR[new Date(ms).getDay()];
  return dayAbbrev(d.name);
}

// ------------------------------------------------- condition glyph mapping

export type ConditionKind = 'sun' | 'moon' | 'partly' | 'cloud' | 'rain' | 'storm' | 'snow';

/** Map an NWS period's shortForecast to a glyph kind (home strips). */
export function conditionKind(p: Pick<NwsPeriod, 'shortForecast' | 'isDaytime'>): ConditionKind {
  const s = (p.shortForecast || '').toLowerCase();
  if (/thunder|tornado|storm/.test(s)) return 'storm';
  if (/snow|sleet|flurr|freez|blizzard/.test(s)) return 'snow';
  if (/rain|shower|drizzle/.test(s)) return 'rain';
  if (/partly|mostly cloudy|mostly sunny/.test(s)) return 'partly';
  if (/cloud|overcast|fog|haze/.test(s)) return 'cloud';
  return p.isDaytime ? 'sun' : 'moon';
}
