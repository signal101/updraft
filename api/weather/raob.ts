import type {
  RaobProfile,
  RaobProfileLevel,
  RaobSoundingResponse,
  RaobStationMeta,
  RaobTimesResponse,
} from "../../contracts/raob";
import { RAOB_STATION_BY_ID, RAOB_STATIONS } from "../../src/lib/raob-stations";
import { USER_AGENT } from "./upstream";

// IEM raob.py connector for observed soundings.
// Verified live 2026-08-03:
//   - raob.py requires the EXACT sounding valid time (it does NOT snap);
//     `ts` must be full ISO with seconds (…T00:00:00Z). We therefore step
//     back through the 00Z/12Z cycle: latest candidate, then −12 h, then
//     −24 h (max 2 retries) until a profile appears.
//   - null tmpc/dwpc/drct/sknt are common at bounds (e.g. the sub-surface
//     1000 hPa level) and pass through as null.
// Caching: 30 min TTL per station+valid (soundings are immutable once
// ingested), plus a last-good stale fallback retained for 6 h so an IEM
// outage never blanks the panel.

export const RAOB_API = "https://mesonet.agron.iastate.edu/json/raob.py";
const CACHE_TTL_MS = 30 * 60 * 1000;
const LAST_GOOD_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_STEPBACKS = 2; // mission: step back 12 h, max 2 retries

interface CacheEntry {
  profile: RaobProfile;
  fetchedAtMs: number;
  fetchedAt: string; // ISO
}

const cache = new Map<string, CacheEntry>(); // key `${station}:${valid}`
const lastGood = new Map<string, CacheEntry>(); // key station

function cacheKey(station: string, valid: string) {
  return `${station}:${valid}`;
}

/**
 * Candidate valid times: the latest 00Z/12Z at or before `nowMs`, stepping
 * back 12 h per retry (MAX_STEPBACKS retries → 3 attempts total).
 */
export function candidateValidTimes(nowMs: number): string[] {
  const out: string[] = [];
  const t = new Date(nowMs);
  const h = t.getUTCHours();
  // Latest 00Z or 12Z at or before now.
  const base = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), h >= 12 ? 12 : 0, 0, 0));
  for (let i = 0; i <= MAX_STEPBACKS; i++) {
    out.push(new Date(base.getTime() - i * 12 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"));
  }
  return out;
}

/** raob.py URL for one station + exact valid time (seconds required). */
export function raobUrl(station: string, validIso: string): string {
  return `${RAOB_API}?station=${encodeURIComponent(station)}&ts=${encodeURIComponent(validIso)}`;
}

interface RawRaobResponse {
  profiles?: Array<{
    station?: string;
    valid?: string;
    profile?: Array<Partial<RaobProfileLevel> | null>;
  }>;
}

/** Normalize a raw raob.py profile into the contract shape (nulls kept). */
export function normalizeProfile(raw: NonNullable<RawRaobResponse["profiles"]>[number], station: string): RaobProfile | null {
  if (!raw || !Array.isArray(raw.profile) || raw.profile.length === 0) return null;
  const profile: RaobProfileLevel[] = [];
  for (const l of raw.profile) {
    if (!l || l.pres == null || !isFinite(Number(l.pres))) continue;
    const num = (v: unknown): number | null => (v == null || !isFinite(Number(v)) ? null : Number(v));
    profile.push({
      pres: Number(l.pres),
      hght: num(l.hght),
      tmpc: num(l.tmpc),
      dwpc: num(l.dwpc),
      drct: num(l.drct),
      sknt: num(l.sknt),
    });
  }
  if (profile.length < 5) return null;
  profile.sort((a, b) => b.pres - a.pres);
  return { station, valid: raw.valid ?? "", profile };
}

async function fetchProfile(station: string, validIso: string): Promise<RaobProfile | null> {
  const res = await fetch(raobUrl(station, validIso), {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`raob.py HTTP ${res.status}`);
  const body = (await res.json()) as RawRaobResponse;
  const raw = body.profiles?.[0];
  if (!raw) return null;
  return normalizeProfile(raw, station);
}

/**
 * Latest available sounding for a 4-char station id. Tries the latest 00/12Z
 * then steps back 12 h (max 2 retries). Serves last-good (≤ 6 h old) with
 * stale=true when the upstream fails or has no data.
 */
export async function getLatestSounding(stationId: string, nowMs = Date.now()): Promise<RaobSoundingResponse> {
  const stationMeta = RAOB_STATION_BY_ID.get(stationId);
  if (!stationMeta) throw new Error(`unknown RAOB station: ${stationId}`);

  for (const valid of candidateValidTimes(nowMs)) {
    const key = cacheKey(stationId, valid);
    const hit = cache.get(key);
    if (hit && nowMs - hit.fetchedAtMs < CACHE_TTL_MS) {
      return { profile: hit.profile, stationMeta, fetchedAt: hit.fetchedAt, stale: false };
    }
    try {
      const profile = await fetchProfile(stationId, valid);
      if (!profile) continue; // no launch at this cycle — step back 12 h
      profile.valid = profile.valid || valid;
      const entry: CacheEntry = { profile, fetchedAtMs: nowMs, fetchedAt: new Date(nowMs).toISOString() };
      cache.set(key, entry);
      lastGood.set(stationId, entry);
      return { profile, stationMeta, fetchedAt: entry.fetchedAt, stale: false };
    } catch {
      // upstream error — try older cycle, then fall to last-good below
    }
  }

  const good = lastGood.get(stationId);
  if (good && nowMs - good.fetchedAtMs < LAST_GOOD_MS) {
    return { profile: good.profile, stationMeta, fetchedAt: good.fetchedAt, stale: true };
  }
  throw new Error(`no sounding available for ${stationId}`);
}

/**
 * Normalize a requested valid time to the exact ISO raob.py needs (full
 * seconds, Z). Only 00Z/12Z synoptic cycles are accepted — anything else
 * can never have a radiosonde launch. Null when invalid.
 */
export function normalizeValidTime(valid: string): string | null {
  const ms = Date.parse(valid);
  if (!isFinite(ms)) return null;
  const d = new Date(ms);
  if (d.getUTCHours() % 12 !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0) return null;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * A specific historical 00/12Z cycle for a station. Same caching + last-good
 * stale semantics as getLatestSounding (past cycles are immutable once
 * ingested, so a fresh cache hit is served for the full TTL). Throws when
 * the cycle has no data and no last-good exists — the caller turns that
 * into an honest 404/502; we never fabricate a profile.
 */
export async function getSounding(stationId: string, valid: string, nowMs = Date.now()): Promise<RaobSoundingResponse> {
  const stationMeta = RAOB_STATION_BY_ID.get(stationId);
  if (!stationMeta) throw new Error(`unknown RAOB station: ${stationId}`);
  const validIso = normalizeValidTime(valid);
  if (!validIso) throw new Error(`invalid sounding valid time: ${valid}`);

  const key = cacheKey(stationId, validIso);
  const hit = cache.get(key);
  if (hit && nowMs - hit.fetchedAtMs < CACHE_TTL_MS) {
    return { profile: hit.profile, stationMeta, fetchedAt: hit.fetchedAt, stale: false };
  }
  try {
    const profile = await fetchProfile(stationId, validIso);
    if (profile) {
      profile.valid = profile.valid || validIso;
      const entry: CacheEntry = { profile, fetchedAtMs: nowMs, fetchedAt: new Date(nowMs).toISOString() };
      cache.set(key, entry);
      lastGood.set(stationId, entry);
      return { profile, stationMeta, fetchedAt: entry.fetchedAt, stale: false };
    }
  } catch {
    // upstream error — fall to the same-cycle stale fallback below
  }
  // Stale fallback must be THIS cycle — serving a different valid time in
  // response to an explicit-cycle request would be fabrication. (Past
  // cycles are immutable once ingested, so an expired cache copy is still
  // truthful, just possibly not re-verified.)
  const staleHit = cache.get(key);
  if (staleHit && nowMs - staleHit.fetchedAtMs < LAST_GOOD_MS) {
    return { profile: staleHit.profile, stationMeta, fetchedAt: staleHit.fetchedAt, stale: true };
  }
  throw new Error(`no sounding available for ${stationId} at ${validIso}`);
}

// ------------------------------------------------- recent-cycle inventory

const TIMES_CACHE_TTL_MS = 30 * 60 * 1000;
const TIMES_PROBE_COUNT = 10; // last 10 00/12Z cycles (~5 days)
const TIMES_PROBE_CONCURRENCY = 4;
const TIMES_PROBE_TIMEOUT_MS = 6_000;

interface TimesCacheEntry {
  times: string[];
  fetchedAtMs: number;
  fetchedAt: string;
}

const timesCache = new Map<string, TimesCacheEntry>(); // key station

/** The `count` most recent 00/12Z cycles at or before `nowMs`, descending. */
export function recentCycleTimes(nowMs: number, count = TIMES_PROBE_COUNT): string[] {
  const t = new Date(nowMs);
  const base = new Date(
    Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours() >= 12 ? 12 : 0, 0, 0),
  );
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(new Date(base.getTime() - i * 12 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"));
  }
  return out;
}

/** True when this cycle is confirmed to have a usable profile (cache or a
 * live empty-profiles probe). Errors count as "unknown" → not listed. */
async function probeCycle(station: string, validIso: string, nowMs: number): Promise<boolean> {
  const hit = cache.get(cacheKey(station, validIso));
  if (hit && nowMs - hit.fetchedAtMs < CACHE_TTL_MS) return true;
  try {
    const res = await fetch(raobUrl(station, validIso), {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMES_PROBE_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as RawRaobResponse;
    const raw = body.profiles?.[0];
    return raw != null && normalizeProfile(raw, station) != null;
  } catch {
    return false;
  }
}

/**
 * Recent sounding times for a station: the cycles among the last 10 00/12Z
 * that HAVE data, descending. raob.py's empty `profiles: []` is a clean
 * no-launch signal, so this is a real inventory, not a guess. Probes run
 * with modest concurrency and the result is cached 30 min.
 */
export async function getRecentSoundingTimes(stationId: string, nowMs = Date.now()): Promise<RaobTimesResponse> {
  const stationMeta = RAOB_STATION_BY_ID.get(stationId);
  if (!stationMeta) throw new Error(`unknown RAOB station: ${stationId}`);

  const hit = timesCache.get(stationId);
  if (hit && nowMs - hit.fetchedAtMs < TIMES_CACHE_TTL_MS) {
    return { station: stationId, stationMeta, times: hit.times, fetchedAt: hit.fetchedAt };
  }

  const cycles = recentCycleTimes(nowMs);
  const hasData = new Array<boolean>(cycles.length).fill(false);
  // Worker-pool fan-out: TIMES_PROBE_CONCURRENCY in flight at most.
  let next = 0;
  async function worker() {
    while (next < cycles.length) {
      const i = next++;
      hasData[i] = await probeCycle(stationId, cycles[i], nowMs);
    }
  }
  await Promise.all(Array.from({ length: Math.min(TIMES_PROBE_CONCURRENCY, cycles.length) }, worker));

  const times = cycles.filter((_, i) => hasData[i]);
  const entry: TimesCacheEntry = { times, fetchedAtMs: nowMs, fetchedAt: new Date(nowMs).toISOString() };
  timesCache.set(stationId, entry);
  return { station: stationId, stationMeta, times, fetchedAt: entry.fetchedAt };
}

/** Great-circle distance (km) — used server-side for nearest-station picks. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Nearest RAOB station to (lat, lon) by great-circle distance. */
export function nearestRaobStation(lat: number, lon: number): RaobStationMeta | null {
  let best: RaobStationMeta | null = null;
  let bestKm = Infinity;
  for (const s of RAOB_STATIONS) {
    const d = haversineKm(lat, lon, s.lat, s.lon);
    if (d < bestKm) {
      bestKm = d;
      best = s;
    }
  }
  return best;
}
