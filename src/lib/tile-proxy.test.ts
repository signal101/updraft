import { describe, expect, it } from 'vitest';
import {
  TILE_PROXY_RECOVER_MS,
  TILE_PROXY_TRIP_FAILURES,
  createTileCircuitBreaker,
  proxiedTileUrl,
} from './tile-proxy';

describe('proxiedTileUrl', () => {
  it('builds same-origin proxy paths per kind', () => {
    expect(proxiedTileUrl('ridge', 'USCOMP-N0Q-202608040230/{z}/{x}/{y}.png')).toBe(
      '/api/tiles/ridge/USCOMP-N0Q-202608040230/{z}/{x}/{y}.png',
    );
    expect(proxiedTileUrl('glm', '{z}/{x}/{y}.png')).toBe('/api/tiles/glm/{z}/{x}/{y}.png');
  });
});

describe('tile-proxy circuit breaker', () => {
  it('starts closed (proxy usable) and a success keeps it closed', () => {
    const b = createTileCircuitBreaker();
    expect(b.shouldUseProxy(1_000)).toBe(true);
    b.recordSuccess();
    b.recordFailure(1_000);
    b.recordSuccess(); // success resets the consecutive count
    b.recordFailure(2_000);
    b.recordFailure(3_000);
    // Only 2 consecutive failures since the last success — still closed.
    expect(b.shouldUseProxy(4_000)).toBe(true);
    expect(b.snapshot(4_000).open).toBe(false);
  });

  it('opens after N consecutive failures and stays open for the cooldown', () => {
    const b = createTileCircuitBreaker();
    const t0 = 10_000;
    for (let i = 0; i < TILE_PROXY_TRIP_FAILURES; i++) b.recordFailure(t0 + i);
    expect(b.snapshot(t0 + 2).open).toBe(true);
    expect(b.shouldUseProxy(t0 + 100)).toBe(false); // direct-origin fallback
    expect(b.shouldUseProxy(t0 + TILE_PROXY_RECOVER_MS - 1)).toBe(false);
  });

  it('half-opens after 60 s: a success closes, a failure re-opens', () => {
    const b = createTileCircuitBreaker();
    const t0 = 20_000;
    for (let i = 0; i < TILE_PROXY_TRIP_FAILURES; i++) b.recordFailure(t0);
    const afterCooldown = t0 + TILE_PROXY_RECOVER_MS + 1;
    // Half-open trial allowed…
    expect(b.shouldUseProxy(afterCooldown)).toBe(true);
    // …and a success during the trial fully closes the breaker.
    b.recordSuccess();
    expect(b.snapshot(afterCooldown + 1).open).toBe(false);
    // Trip again, wait out the cooldown, then fail the trial → immediate re-open.
    for (let i = 0; i < TILE_PROXY_TRIP_FAILURES; i++) b.recordFailure(afterCooldown + 10);
    const retry = afterCooldown + 10 + TILE_PROXY_RECOVER_MS + 1;
    expect(b.shouldUseProxy(retry)).toBe(true);
    b.recordFailure(retry + 1);
    expect(b.snapshot(retry + 1).open).toBe(true);
    expect(b.shouldUseProxy(retry + 100)).toBe(false);
  });
});
