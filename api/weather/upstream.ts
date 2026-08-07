import type { SourceHealth, SourceId, SourceState } from "../../contracts/weather";

// Robust upstream fetch core for the weather data plane.
// - per-source config (cadence, timeout 8s, 1 retry after 2s, descriptive UA)
// - in-memory cache { data, fetchedAt, expiresAt }
// - last-good retention (30 min): serves `stale: true` payload on outage
// - per-source health tracker feeding weather.health

export const USER_AGENT = "updraft/0.1 (educational severe-weather platform)";
export const LAST_GOOD_RETENTION_MS = 30 * 60 * 1000;

export interface SourceConfig {
  id: SourceId;
  label: string;
  cadenceSec: number;
  timeoutMs: number;
  retries: number;
  retryDelayMs: number;
  headers: Record<string, string>;
}

export const SOURCE_CONFIGS: Record<SourceId, SourceConfig> = {
  probsevere: {
    id: "probsevere",
    label: "ProbSevere v3 (MRMS)",
    cadenceSec: 120,
    timeoutMs: 8000,
    retries: 1,
    retryDelayMs: 2000,
    headers: { "User-Agent": USER_AGENT, Accept: "application/json,text/html" },
  },
  "nws-alerts": {
    id: "nws-alerts",
    label: "NWS Active Alerts (api.weather.gov)",
    cadenceSec: 30,
    timeoutMs: 8000,
    retries: 1,
    retryDelayMs: 2000,
    headers: { "User-Agent": USER_AGENT, Accept: "application/geo+json" },
  },
  "spc-outlook": {
    id: "spc-outlook",
    label: "SPC Convective Outlook",
    cadenceSec: 600,
    timeoutMs: 8000,
    retries: 1,
    retryDelayMs: 2000,
    headers: { "User-Agent": USER_AGENT, Accept: "application/geo+json,application/json" },
  },
  "spc-watch": {
    id: "spc-watch",
    label: "SPC Watches (RSS)",
    cadenceSec: 60,
    timeoutMs: 8000,
    retries: 1,
    retryDelayMs: 2000,
    headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml,text/xml" },
  },
};

interface CacheEntry {
  body: string;
  fetchedAt: number; // epoch ms
  expiresAt: number; // epoch ms
}

interface SourceStats {
  lastOk: number | null;
  latencyMs: number | null;
  consecutiveFailures: number;
  lastError: string | null;
}

export interface UpstreamResult {
  body: string;
  fetchedAt: string; // ISO
  stale: boolean;
}

export interface FetchOptions {
  /** Cache TTL in seconds. Ignored when ttlFromResponse returns a value. */
  ttlSec: number;
  /** Derive TTL (seconds) from response headers (e.g. NWS Expires). */
  ttlFromResponse?: (headers: Headers) => number | null;
  /** Extra request headers merged over the source defaults. */
  headers?: Record<string, string>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class UpstreamCore {
  private cache = new Map<string, CacheEntry>();
  private lastGood = new Map<string, { body: string; fetchedAt: number }>();
  private stats = new Map<SourceId, SourceStats>();
  private fetchImpl: FetchLike;
  private now: () => number;

  constructor(
    fetchImpl: FetchLike = (input, init) => fetch(input, init),
    now: () => number = () => Date.now(),
  ) {
    this.fetchImpl = fetchImpl;
    this.now = now;
  }

  private statsFor(id: SourceId): SourceStats {
    let s = this.stats.get(id);
    if (!s) {
      s = { lastOk: null, latencyMs: null, consecutiveFailures: 0, lastError: null };
      this.stats.set(id, s);
    }
    return s;
  }

  /**
   * Fetch `url` for source `cfg`, keyed in the cache by `cacheKey`.
   * Serves fresh cache when possible; on outage serves last-good (30 min)
   * with stale:true; otherwise rethrows the upstream error.
   */
  async fetchText(cfg: SourceConfig, cacheKey: string, url: string, opts: FetchOptions): Promise<UpstreamResult> {
    const now = this.now();
    const hit = this.cache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return { body: hit.body, fetchedAt: new Date(hit.fetchedAt).toISOString(), stale: false };
    }

    const stats = this.statsFor(cfg.id);
    try {
      const { body, ttlSec, latencyMs } = await this.fetchWithRetry(cfg, url, opts);
      const fetchedAt = this.now();
      this.cache.set(cacheKey, { body, fetchedAt, expiresAt: fetchedAt + ttlSec * 1000 });
      this.lastGood.set(cacheKey, { body, fetchedAt });
      stats.lastOk = fetchedAt;
      stats.latencyMs = latencyMs;
      stats.consecutiveFailures = 0;
      stats.lastError = null;
      return { body, fetchedAt: new Date(fetchedAt).toISOString(), stale: false };
    } catch (err) {
      stats.consecutiveFailures += 1;
      stats.lastError = err instanceof Error ? err.message : String(err);
      const good = this.lastGood.get(cacheKey);
      if (good && this.now() - good.fetchedAt <= LAST_GOOD_RETENTION_MS) {
        return { body: good.body, fetchedAt: new Date(good.fetchedAt).toISOString(), stale: true };
      }
      throw err;
    }
  }

  private async fetchWithRetry(
    cfg: SourceConfig,
    url: string,
    opts: FetchOptions,
  ): Promise<{ body: string; ttlSec: number; latencyMs: number }> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= cfg.retries; attempt++) {
      if (attempt > 0) await sleep(cfg.retryDelayMs);
      const started = this.now();
      try {
        const res = await this.fetchImpl(url, {
          headers: { ...cfg.headers, ...(opts.headers ?? {}) },
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
        const latencyMs = this.now() - started;
        if (!res.ok) {
          throw new Error(`upstream ${cfg.id} responded ${res.status} for ${url}`);
        }
        const body = await res.text();
        const ttlSec = opts.ttlFromResponse?.(res.headers) ?? opts.ttlSec;
        return { body, ttlSec, latencyMs };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  // State machine: ok <1x cadence since lastOk, degraded 1-2x,
  // down >2x or consecutiveFailures >= 3.
  healthFor(cfg: SourceConfig): SourceHealth {
    const stats = this.statsFor(cfg.id);
    const now = this.now();
    const ageSec = stats.lastOk == null ? Infinity : (now - stats.lastOk) / 1000;
    let state: SourceState;
    let detail: string | undefined;
    if (stats.lastOk != null && ageSec < cfg.cadenceSec && stats.consecutiveFailures === 0) {
      state = "ok";
    } else if (stats.lastOk != null && ageSec < 2 * cfg.cadenceSec && stats.consecutiveFailures < 3) {
      state = "degraded";
      detail = stats.lastError
        ? `last fetch failed: ${stats.lastError}`
        : "upstream is older than one cadence";
    } else {
      state = "down";
      detail =
        stats.lastOk == null
          ? "no successful fetch yet"
          : stats.lastError
            ? `fetch failing: ${stats.lastError}`
            : "no successful fetch within two cadences";
    }
    return {
      id: cfg.id,
      label: cfg.label,
      state,
      lastOk: stats.lastOk == null ? null : new Date(stats.lastOk).toISOString(),
      latencyMs: stats.latencyMs,
      cadenceSec: cfg.cadenceSec,
      ...(detail && state !== "ok" ? { detail } : {}),
    };
  }

  health(): SourceHealth[] {
    return Object.values(SOURCE_CONFIGS).map((cfg) => this.healthFor(cfg));
  }

  /** True when stats are missing or older than one cadence — i.e. health
   *  would report degraded/down even though nobody has fetched lately. */
  needsProbe(cfg: SourceConfig): boolean {
    const stats = this.stats.get(cfg.id);
    if (!stats || stats.lastOk == null) return true;
    return this.now() - stats.lastOk > cfg.cadenceSec * 1000;
  }

  /**
   * Active liveness probe: a real GET against the source's canonical URL,
   * updating health stats only (does not touch the data cache). Never throws.
   */
  async probe(cfg: SourceConfig, url: string): Promise<void> {
    const stats = this.statsFor(cfg.id);
    try {
      const { latencyMs } = await this.fetchWithRetry(cfg, url, { ttlSec: 0 });
      stats.lastOk = this.now();
      stats.latencyMs = latencyMs;
      stats.consecutiveFailures = 0;
      stats.lastError = null;
    } catch (err) {
      stats.consecutiveFailures += 1;
      stats.lastError = err instanceof Error ? err.message : String(err);
    }
  }
}

// Shared singleton used by the live routers.
export const upstream = new UpstreamCore();
