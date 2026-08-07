import type { AlertEvent, AlertPoint, AlertsResponse } from "../../contracts/weather";
import { WARNING_EVENTS } from "../../contracts/weather";
import { SOURCE_CONFIGS, upstream, type UpstreamCore } from "./upstream";

export const NWS_ALERTS_URL = "https://api.weather.gov/alerts/active";
// Ban-safety floor: never cache for less than this even if upstream Expires is sooner.
const MIN_TTL_SEC = 30;

/** Stable point label for URLs and cache keys — 2-decimal rounding keeps the
 * cache shared across sub-km location jitter (NWS resolves points to zones). */
export function pointLabel(point: AlertPoint): string {
  return `${point.lat.toFixed(2)},${point.lon.toFixed(2)}`;
}

export function alertsUrl(event?: AlertEvent, point?: AlertPoint): string {
  // NEVER send `limit` — upstream 400s (verified). Omit `event` when absent.
  // `point=LAT,LON` is supported upstream (verified: intersecting alerts only).
  const parts: string[] = [];
  if (event) parts.push(`event=${encodeURIComponent(event)}`);
  if (point) parts.push(`point=${pointLabel(point)}`);
  return parts.length ? `${NWS_ALERTS_URL}?${parts.join("&")}` : NWS_ALERTS_URL;
}

/** Respect upstream `Expires`, clamped to a >=30s floor. */
export function ttlFromExpires(headers: Headers, now: number = Date.now()): number | null {
  const expires = headers.get("expires");
  if (!expires) return null;
  const ms = Date.parse(expires) - now;
  if (Number.isNaN(ms)) return null;
  return Math.max(MIN_TTL_SEC, Math.floor(ms / 1000));
}

export async function getAlerts(
  event?: AlertEvent,
  point?: AlertPoint,
  core: UpstreamCore = upstream,
): Promise<AlertsResponse> {
  const cfg = SOURCE_CONFIGS["nws-alerts"];
  const url = alertsUrl(event, point);
  const cacheKey = `nws-alerts:${event ?? "all"}${point ? `:${pointLabel(point)}` : ""}`;
  const res = await core.fetchText(cfg, cacheKey, url, {
    ttlSec: MIN_TTL_SEC,
    ttlFromResponse: (headers) => ttlFromExpires(headers),
  });
  const json = JSON.parse(res.body) as { features?: unknown[] };
  return {
    fetchedAt: res.fetchedAt,
    stale: res.stale,
    features: (json.features ?? []) as AlertsResponse["features"],
  };
}

// Re-export so the router and tests share one curated list (contract-owned).
export { WARNING_EVENTS };

const WARNING_EVENT_SET: ReadonlySet<string> = new Set(WARNING_EVENTS);

/** True when an alert event name is one of the curated severe warning products. */
export function isWarningEvent(event: unknown): boolean {
  return typeof event === "string" && WARNING_EVENT_SET.has(event);
}

/**
 * One national /alerts/active query (no event param — a single round trip
 * covers every product), filtered to the curated WARNING_EVENTS list. Zone
 * join for geometry:null entries happens in ugc.ts (router composes both).
 * Keeps the same retry/cache/freshness semantics as getAlerts.
 */
export async function getWarnings(core: UpstreamCore = upstream): Promise<AlertsResponse> {
  const res = await getAlerts(undefined, undefined, core);
  return { ...res, features: res.features.filter((f) => isWarningEvent(f.properties?.event)) };
}
