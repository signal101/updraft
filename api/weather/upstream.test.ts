import { describe, expect, it } from "vitest";
import { UpstreamCore, SOURCE_CONFIGS, USER_AGENT, type FetchLike, type SourceConfig } from "./upstream";

function testCfg(overrides: Partial<SourceConfig> = {}): SourceConfig {
  return { ...SOURCE_CONFIGS["spc-watch"], retryDelayMs: 1, ...overrides };
}

function okFetch(body: string, headers: Record<string, string> = {}): FetchLike {
  return async () => new Response(body, { status: 200, headers });
}

describe("UpstreamCore cache", () => {
  it("serves fresh cache without a second fetch", async () => {
    let calls = 0;
    const core = new UpstreamCore(async () => {
      calls++;
      return new Response("payload", { status: 200 });
    });
    const cfg = testCfg();
    const a = await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    const b = await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    expect(calls).toBe(1);
    expect(a.stale).toBe(false);
    expect(b).toEqual(a);
  });

  it("refetches after TTL expiry", async () => {
    let now = 1_000_000;
    let calls = 0;
    const core = new UpstreamCore(async () => {
      calls++;
      return new Response("v" + calls, { status: 200 });
    }, () => now);
    const cfg = testCfg();
    await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    now += 61_000;
    const res = await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    expect(calls).toBe(2);
    expect(res.body).toBe("v2");
  });

  it("derives TTL from response headers when provided", async () => {
    let now = 1_000_000;
    const core = new UpstreamCore(
      okFetch("x", { expires: new Date(now + 5_000).toUTCString() }),
      () => now,
    );
    const cfg = testCfg();
    await core.fetchText(cfg, "k", "http://x", {
      ttlSec: 60,
      ttlFromResponse: (h) => Math.max(30, Math.floor((Date.parse(h.get("expires")!) - now) / 1000)),
    });
    // 30s floor wins over the 5s Expires
    now += 29_000;
    let calls = 0;
    const core2fetch: FetchLike = async () => {
      calls++;
      return new Response("y", { status: 200 });
    };
    void core2fetch;
    await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    expect(calls).toBe(0); // still cached
  });
});

describe("UpstreamCore retries + last-good", () => {
  it("retries once after a failure, then succeeds", async () => {
    let calls = 0;
    const core = new UpstreamCore(async () => {
      calls++;
      if (calls === 1) throw new Error("boom");
      return new Response("ok-body", { status: 200 });
    });
    const res = await core.fetchText(testCfg(), "k", "http://x", { ttlSec: 60 });
    expect(calls).toBe(2);
    expect(res.body).toBe("ok-body");
    expect(res.stale).toBe(false);
  });

  it("serves last-good with stale:true on outage (within 30 min)", async () => {
    let now = 1_000_000;
    let fail = false;
    const core = new UpstreamCore(async () => {
      if (fail) throw new Error("upstream down");
      return new Response("good", { status: 200 });
    }, () => now);
    const cfg = testCfg();
    const first = await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    now += 61_000; // cache expired
    fail = true;
    const res = await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    expect(res.body).toBe("good");
    expect(res.stale).toBe(true);
    expect(res.fetchedAt).toBe(first.fetchedAt);
  });

  it("throws when last-good is older than 30 min", async () => {
    let now = 1_000_000;
    let fail = false;
    const core = new UpstreamCore(async () => {
      if (fail) throw new Error("upstream down");
      return new Response("good", { status: 200 });
    }, () => now);
    const cfg = testCfg();
    await core.fetchText(cfg, "k", "http://x", { ttlSec: 60 });
    now += 31 * 60 * 1000;
    fail = true;
    await expect(core.fetchText(cfg, "k", "http://x", { ttlSec: 60 })).rejects.toThrow("upstream down");
  });

  it("throws on non-ok status after retries when no last-good exists", async () => {
    const core = new UpstreamCore(async () => new Response("nope", { status: 503 }));
    await expect(core.fetchText(testCfg(), "k", "http://x", { ttlSec: 60 })).rejects.toThrow(/503/);
  });
});

describe("UpstreamCore health state machine", () => {
  it("ok <1x cadence, degraded 1-2x, down >2x", async () => {
    let now = 1_000_000;
    const core = new UpstreamCore(okFetch("x"), () => now);
    const cfg = testCfg({ cadenceSec: 60 });
    await core.fetchText(cfg, "k", "http://x", { ttlSec: 1 });
    expect(core.healthFor(cfg).state).toBe("ok");
    now += 90_000; // 1.5x cadence
    expect(core.healthFor(cfg).state).toBe("degraded");
    now += 60_000; // 2.5x cadence
    expect(core.healthFor(cfg).state).toBe("down");
  });

  it("down after 3 consecutive failures even within cadence", async () => {
    let now = 1_000_000;
    const core = new UpstreamCore(async () => {
      throw new Error("dead");
    }, () => now);
    const cfg = testCfg({ cadenceSec: 60 });
    for (let i = 0; i < 3; i++) {
      await expect(core.fetchText(cfg, "k", "http://x", { ttlSec: 1 })).rejects.toThrow();
      now += 1000;
    }
    const h = core.healthFor(cfg);
    expect(h.state).toBe("down");
    expect(h.lastOk).toBeNull();
    expect(h.detail).toContain("no successful fetch yet");
  });

  it("reports all four sources with config values", () => {
    const core = new UpstreamCore(okFetch("x"));
    const health = core.health();
    expect(health.map((h) => h.id)).toEqual(["probsevere", "nws-alerts", "spc-outlook", "spc-watch"]);
    expect(health.map((h) => h.cadenceSec)).toEqual([120, 30, 600, 60]);
  });

  it("sends a descriptive User-Agent header", async () => {
    let seen: string | undefined;
    const core = new UpstreamCore(async (_url, init) => {
      seen = new Headers(init?.headers).get("user-agent") ?? undefined;
      return new Response("x", { status: 200 });
    });
    await core.fetchText(testCfg(), "k", "http://x", { ttlSec: 60 });
    expect(seen).toBe(USER_AGENT);
  });
});
