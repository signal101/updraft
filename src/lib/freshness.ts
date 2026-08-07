// Freshness semantics per api-contract.md:
//   fresh  < 1× cadence
//   aging  1–2× cadence
//   stale  > 2× cadence (or server flagged stale:true / fetch failing)

export type FreshnessState = 'fresh' | 'aging' | 'stale' | 'unknown';

export interface FreshnessInput {
  /** ISO timestamp of last successful fetch/issuance. Null → unknown. */
  lastOk: string | number | Date | null | undefined;
  /** Expected upstream cadence in seconds. */
  cadenceSec: number;
  /** Server-side stale flag wins over age math. */
  stale?: boolean;
}

export function computeFreshness({ lastOk, cadenceSec, stale }: FreshnessInput, now: number = Date.now()): FreshnessState {
  if (stale) return 'stale';
  if (!lastOk) return 'unknown';
  const t = new Date(lastOk).getTime();
  if (Number.isNaN(t)) return 'unknown';
  const ageSec = Math.max(0, (now - t) / 1000);
  if (ageSec < cadenceSec) return 'fresh';
  if (ageSec <= 2 * cadenceSec) return 'aging';
  return 'stale';
}

/** Human cadence label for tooltips: "every 30m", "every 60s", "every 5m". */
export function cadenceLabel(cadenceSec: number): string {
  if (cadenceSec < 120) return `every ${cadenceSec}s`;
  if (cadenceSec % 3600 === 0) return `every ${cadenceSec / 3600}h`;
  return `every ${Math.round(cadenceSec / 60)}m`;
}

/** Standard source cadences (seconds) used across the app. */
export const CADENCE = {
  nwsForecast: 3600, // browser-direct, 1h TTL
  nwsAlerts: 60,
  spcOutlook: 600,
  spcWatch: 60,
  mcd: 300, // IEM spc_mcd.geojson, 5-min server cache
  sps: 120, // IEM sps.geojson, 2-min server cache
  probSevere: 120,
  iemRadar: 300,
  lsr: 600, // IEM local storm reports, 10-min server cache
} as const;

// ---------------------------------------------------------------- fetch bus
// Lightweight global registry: any panel that fetches reports here so the
// header "DATA …" clock + mini-Status popover reflect real app activity.

export interface FetchReport {
  source: string; // 'NWS FORECAST', 'SPC OUTLOOK', …
  at: number; // Date.now()
  cadenceSec: number;
  stale?: boolean;
}

const bus = new Map<string, FetchReport>();
const listeners = new Set<() => void>();
let snapshot: FetchReport[] = [];

export function reportFetch(report: FetchReport): void {
  bus.set(report.source, report);
  snapshot = [...bus.values()].sort((a, b) => a.source.localeCompare(b.source));
  listeners.forEach((fn) => fn());
}

export function getFetchReports(): FetchReport[] {
  return snapshot;
}

export function subscribeFetchReports(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Worst-case freshness across all reported sources (for the global clock chip). */
export function globalFreshness(now: number = Date.now()): { state: FreshnessState; latestAt: number | null } {
  const reports = getFetchReports();
  if (reports.length === 0) return { state: 'unknown', latestAt: null };
  let state: FreshnessState = 'fresh';
  let latestAt = 0;
  for (const r of reports) {
    latestAt = Math.max(latestAt, r.at);
    const s = computeFreshness({ lastOk: r.at, cadenceSec: r.cadenceSec, stale: r.stale }, now);
    if (s === 'stale') state = 'stale';
    else if (s === 'aging' && state === 'fresh') state = 'aging';
  }
  return { state, latestAt: latestAt || null };
}
