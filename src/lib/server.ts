// Server-data access layer — real wiring over the tRPC `weather` router
// (api-contract.md). Two consumption styles:
//
//  - React hooks (useHealth / useSpcOutlook / useSpcWatches / useAlerts) built
//    on the shared `trpc` react client from `@/providers/trpc`, with the
//    contract's poll cadences as refetch intervals.
//  - Imperative getters (getHealth / getSpcOutlook / getSpcWatches / getAlerts)
//    over a vanilla tRPC client with the same transport — used by non-hook
//    call sites (e.g. Navbar's watch dot) that predate the hook seam.
//
// Freshness semantics are unchanged: every payload carries `fetchedAt` and a
// server `stale` flag; callers keep rendering last-good data with a stale chip
// and never blank panels.

import { useMemo } from 'react';
import { createTRPCClient, httpBatchLink } from '@trpc/client';
import superjson from 'superjson';
import type { AppRouter } from '../../api/router';
import { trpc } from '@/providers/trpc';

export interface HealthSource {
  id: 'probsevere' | 'nws-alerts' | 'spc-outlook' | 'spc-watch';
  label: string;
  state: 'ok' | 'degraded' | 'down';
  lastOk: string | null;
  latencyMs: number | null;
  cadenceSec: number;
  detail?: string;
}

export interface HealthResponse {
  serverTime: string;
  sources: HealthSource[];
}

export interface SpcOutlookFeature {
  geometry: unknown;
  properties: {
    DN?: number;
    LABEL?: string;
    LABEL2?: string;
    stroke?: string;
    fill?: string;
    ISSUE?: string;
    VALID?: string;
  };
}

export interface SpcOutlookResponse {
  fetchedAt: string;
  stale: boolean;
  issue?: string;
  valid?: string;
  geojson: { type: 'FeatureCollection'; features: SpcOutlookFeature[] };
}

export interface SpcWatch {
  title: string;
  link: string;
  pubDate?: string;
  kind: 'tornado' | 'severe' | 'other';
}

export interface SpcWatchesResponse {
  fetchedAt: string;
  stale: boolean;
  watches: SpcWatch[];
}

export interface AlertFeature {
  geometry: unknown;
  properties: {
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
  };
}

export interface AlertsResponse {
  fetchedAt: string;
  stale: boolean;
  features: AlertFeature[];
}

export type OutlookHazard = 'torn' | 'wind' | 'hail' | 'cat';
export type AlertEventFilter = 'Tornado Warning' | 'Severe Thunderstorm Warning' | 'Tornado Watch' | 'Severe Thunderstorm Watch';
export interface AlertPointFilter {
  lat: number;
  lon: number;
}

// ---------------------------------------------------------------- transport

// Vanilla client for imperative callers — mirrors the provider's transport
// (same url, superjson transformer, cookie credentials).
const vanilla = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: '/api/trpc',
      transformer: superjson,
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: 'include',
        });
      },
    }),
  ],
});

// ------------------------------------------------------- imperative getters

export async function getHealth(): Promise<HealthResponse> {
  return vanilla.weather.health.query();
}

export async function getSpcOutlook(input: { day: 1 | 2 | 3; type: OutlookHazard }): Promise<SpcOutlookResponse> {
  return vanilla.weather.spcOutlook.query(input);
}

export async function getSpcWatches(): Promise<SpcWatchesResponse> {
  return vanilla.weather.spcWatches.query();
}

/** Watch parallelogram geometry (SPC ActiveWW.kmz via proxy). Polls every 60s. */
export function useSpcWatchGeometry() {
  return trpc.weather.spcWatchGeometry.useQuery(undefined, { refetchInterval: 60_000, retry: RETRY });
}

/** Curated national warnings (all WARNING_EVENTS products), zone-joined
 * server-side where possible. Polls every 30s. */
export function useWarnings() {
  return trpc.weather.warnings.useQuery(undefined, { refetchInterval: 30_000, retry: RETRY });
}

/** SPC Mesoscale Discussions (IEM proxy; empty FC is a valid state). Polls every 5m. */
export function useSpcMcd() {
  return trpc.weather.spcMcd.useQuery(undefined, { refetchInterval: 300_000, retry: RETRY });
}

/** Special Weather Statements (IEM sps.geojson; empty FC is a valid state).
 * Polls every 2m — SPS are short-fuse products. `enabled` gates the fetch to
 * the layer toggle. */
export function useSps(enabled = true) {
  return trpc.weather.sps.useQuery(undefined, { enabled, refetchInterval: 120_000, retry: RETRY });
}

export async function getAlerts(input?: {
  event?: AlertEventFilter;
  lat?: number;
  lon?: number;
}): Promise<AlertsResponse> {
  return vanilla.weather.alerts.query(input);
}

// --------------------------------------------------------------------- hooks

const RETRY = 1; // contract: at most 1 retry

/** Server-aggregated per-source health. Polls every 30s. */
export function useHealth() {
  return trpc.weather.health.useQuery(undefined, { refetchInterval: 30_000, retry: RETRY });
}

/** SPC convective outlook for one hazard layer and day (1–3). Polls every 10m. */
export function useSpcOutlook(type: OutlookHazard, day: 1 | 2 | 3 = 1) {
  return trpc.weather.spcOutlook.useQuery({ day, type }, { refetchInterval: 10 * 60_000, retry: RETRY });
}

/** Active SPC watches (parsed RSS). Polls every 60s. */
export function useSpcWatches() {
  return trpc.weather.spcWatches.useQuery(undefined, { refetchInterval: 60_000, retry: RETRY });
}

/** Active NWS alerts, optionally filtered by event and/or point. Polls every 30s. */
export function useAlerts(event?: AlertEventFilter, point?: AlertPointFilter) {
  const input = useMemo(() => {
    if (!event && !point) return undefined;
    return {
      ...(event ? { event } : {}),
      ...(point ? { lat: point.lat, lon: point.lon } : {}),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, point?.lat, point?.lon]);
  return trpc.weather.alerts.useQuery(input, { refetchInterval: 30_000, retry: RETRY });
}
