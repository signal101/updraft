// Client half of the server tile cache proxy (v11 Wave 2D) — routes the
// radar/satellite/GLM tile URL builders through same-origin /api/tiles so the
// server's two-tier cache (memory + disk) answers repeat/loop requests in
// milliseconds instead of ~0.7–0.9 s direct-from-origin. Circuit breaker:
// after N consecutive proxy failures the builders fall back to direct-origin
// URLs for 60 s, then half-open auto-recover (a success closes it again).
//
// SSR/test-safe: outside a browser (vitest node env, server imports of
// satellite.ts) the builders always return the direct-origin URL, so server
// code and existing pure-function tests see no behavior change.

export type TileProxyKind = 'ridge' | 'sat' | 'glm';

export const TILE_PROXY_TRIP_FAILURES = 3;
export const TILE_PROXY_RECOVER_MS = 60_000;

export interface TileCircuitBreaker {
  /** True while the breaker is closed (or in the post-cooldown half-open
   * trial) — callers may route through the proxy. */
  shouldUseProxy(now: number): boolean;
  /** A proxied tile request failed (5xx from the proxy, sustained tile
   * errors). `tripAfter` consecutive failures open the breaker. A failure
   * during the half-open trial re-opens immediately. */
  recordFailure(now: number): void;
  /** Any proxied tile success — resets the consecutive-failure count and
   * closes a half-open breaker. */
  recordSuccess(): void;
  /** Introspection for diagnostics/tests. */
  snapshot(now: number): { open: boolean; consecutiveFailures: number };
}

export function createTileCircuitBreaker(opts?: {
  tripAfter?: number;
  recoverMs?: number;
}): TileCircuitBreaker {
  const tripAfter = opts?.tripAfter ?? TILE_PROXY_TRIP_FAILURES;
  const recoverMs = opts?.recoverMs ?? TILE_PROXY_RECOVER_MS;
  let consecutiveFailures = 0;
  let openUntil = 0;
  return {
    shouldUseProxy(now) {
      if (openUntil === 0) return true;
      // Cooldown elapsed → half-open: allow a trial; recordSuccess closes,
      // recordFailure re-opens.
      return now >= openUntil;
    },
    recordFailure(now) {
      if (openUntil !== 0 && now >= openUntil) {
        // Half-open trial failed — re-open for another cooldown.
        openUntil = now + recoverMs;
        consecutiveFailures = 0;
        return;
      }
      consecutiveFailures += 1;
      if (consecutiveFailures >= tripAfter) {
        openUntil = now + recoverMs;
        consecutiveFailures = 0;
      }
    },
    recordSuccess() {
      consecutiveFailures = 0;
      openUntil = 0;
    },
    snapshot(now) {
      return { open: openUntil > now, consecutiveFailures };
    },
  };
}

// Module-level breaker shared by every tile URL builder + the map's tile
// error/contact listeners. State is per-page-load (deliberate — a proxy
// outage during this session falls back to direct origin until it heals).
const breaker = createTileCircuitBreaker();

function inBrowser(): boolean {
  // globalThis-based (no DOM lib in the server tsconfig — satellite.ts is
  // imported server-side, which pulls this module into that project).
  const w = (globalThis as { window?: { location?: { origin?: unknown } } }).window;
  return typeof w?.location?.origin === 'string';
}

/** True when tile URL builders should route through /api/tiles right now:
 * browser context AND the circuit breaker is closed/half-open. */
export function tileProxyUsable(now: number = Date.now()): boolean {
  return inBrowser() && breaker.shouldUseProxy(now);
}

/** Report a proxied-tile failure (sustained source tile errors from LiveMap). */
export function recordTileProxyFailure(now: number = Date.now()): void {
  breaker.recordFailure(now);
}

/** Report a proxied-tile success (any tile content contact via the proxy). */
export function recordTileProxySuccess(): void {
  breaker.recordSuccess();
}

/** Same-origin proxy URL for a validated tile path (see api/weather/tiles.ts
 * for the per-kind allow-list the suffix must match). */
export function proxiedTileUrl(kind: TileProxyKind, suffix: string): string {
  return `/api/tiles/${kind}/${suffix}`;
}

/**
 * Route a tile template through the proxy when usable, else return the
 * direct-origin URL untouched. `suffix` is the proxy path WITHOUT the kind
 * prefix (e.g. `USCOMP-N0Q-202608040230/{z}/{x}/{y}.png`).
 */
export function tileUrlViaProxy(kind: TileProxyKind, suffix: string, directUrl: string): string {
  return tileProxyUsable() ? proxiedTileUrl(kind, suffix) : directUrl;
}
