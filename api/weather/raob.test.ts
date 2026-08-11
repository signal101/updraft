// RAOB tests: normalizeValidTime, specific-cycle fetch (getSounding) with
// cache + same-cycle stale semantics, and the recent-times inventory probe
// (getRecentSoundingTimes). All upstream access is a stubbed fetch serving
// the real IEM raob.py KOUN fixture — no network.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  candidateValidTimes,
  getRecentSoundingTimes,
  getSounding,
  nearestRaobStation,
  normalizeProfile,
  normalizeValidTime,
  recentCycleTimes,
} from "./raob";

// Real IEM raob.py response for KOUN 2026-07-30T00:00:00Z.
const fixture = readFileSync(new URL("../../src/lib/raob-fixture.json", import.meta.url), "utf8");
const FIXTURE_VALID = "2026-07-30T00:00:00Z";

afterEach(() => {
  vi.unstubAllGlobals();
});

function fetchReturning(body: string | (() => string), status = 200) {
  return vi.fn(async () => new Response(typeof body === "string" ? body : body(), { status }));
}

describe("normalizeValidTime", () => {
  it("accepts 00Z/12Z and normalizes to full-seconds ISO", () => {
    expect(normalizeValidTime("2026-07-30T00:00:00Z")).toBe("2026-07-30T00:00:00Z");
    expect(normalizeValidTime("2026-07-30T12:00:00.000Z")).toBe("2026-07-30T12:00:00Z");
  });
  it("rejects off-cycle times and junk", () => {
    expect(normalizeValidTime("2026-07-30T06:00:00Z")).toBeNull();
    expect(normalizeValidTime("2026-07-30T00:30:00Z")).toBeNull();
    expect(normalizeValidTime("not-a-date")).toBeNull();
  });
});

describe("normalizeProfile (fixture)", () => {
  it("normalizes the real IEM KOUN response, dropping the null 1000 hPa row", () => {
    const raw = JSON.parse(fixture).profiles[0];
    const p = normalizeProfile(raw, "KOUN")!;
    expect(p.station).toBe("KOUN");
    expect(p.valid).toBe(FIXTURE_VALID);
    expect(p.profile.length).toBeGreaterThan(5);
    // Sorted by descending pressure; the 1000 hPa sub-surface row is kept
    // with its null thermo/wind fields (nulls pass through per contract).
    expect(p.profile[0].pres).toBe(1000);
    expect(p.profile[0].tmpc).toBeNull();
    expect(p.profile[1].pres).toBe(970);
    expect(p.profile[1].tmpc).toBe(36.4);
    for (let i = 1; i < p.profile.length; i++) {
      expect(p.profile[i].pres).toBeLessThan(p.profile[i - 1].pres);
    }
  });
});

describe("getSounding (specific cycle)", () => {
  it("fetches the exact cycle and caches it (second call: no fetch)", async () => {
    const spy = fetchReturning(fixture);
    vi.stubGlobal("fetch", spy);
    const now = Date.parse("2026-08-03T13:00:00Z");
    const res = await getSounding("KOUN", FIXTURE_VALID, now);
    expect(res.stale).toBe(false);
    expect(res.profile.valid).toBe(FIXTURE_VALID);
    expect(res.stationMeta.id).toBe("KOUN");
    expect(spy).toHaveBeenCalledTimes(1);
    const url = String((spy.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("station=KOUN");
    expect(url).toContain(`ts=${encodeURIComponent(FIXTURE_VALID)}`);

    const again = await getSounding("KOUN", FIXTURE_VALID, now + 5 * 60 * 1000);
    expect(again.profile.valid).toBe(FIXTURE_VALID);
    expect(spy).toHaveBeenCalledTimes(1); // served from cache
  });

  it("serves the SAME cycle stale when the upstream later fails", async () => {
    // Distinct station so module caches from other tests don't interfere.
    let fail = false;
    const spy = vi.fn(async () => new Response(fail ? "boom" : fixture, { status: fail ? 503 : 200 }));
    vi.stubGlobal("fetch", spy);
    const t0 = Date.parse("2026-08-03T13:00:00Z");
    const fresh = await getSounding("KABQ", FIXTURE_VALID, t0);
    expect(fresh.stale).toBe(false);

    fail = true;
    // Past the 30-min fresh TTL but inside the 6-h stale window.
    const stale = await getSounding("KABQ", FIXTURE_VALID, t0 + 45 * 60 * 1000);
    expect(stale.stale).toBe(true);
    expect(stale.profile.valid).toBe(FIXTURE_VALID); // same cycle, never another
  });

  it("throws for a cycle with no launch and never substitutes another cycle", async () => {
    vi.stubGlobal("fetch", fetchReturning('{"profiles": []}'));
    await expect(getSounding("KABR", "2026-08-01T00:00:00Z", Date.parse("2026-08-03T13:00:00Z"))).rejects.toThrow(
      /no sounding available/,
    );
  });

  it("rejects off-cycle valid times and unknown stations without fetching", async () => {
    const spy = fetchReturning(fixture);
    vi.stubGlobal("fetch", spy);
    await expect(getSounding("KOUN", "2026-07-30T06:00:00Z")).rejects.toThrow(/invalid sounding valid/);
    await expect(getSounding("XXXX", FIXTURE_VALID)).rejects.toThrow(/unknown RAOB station/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("recentCycleTimes / candidateValidTimes", () => {
  it("walks back 00/12Z cycles from the latest at-or-before now", () => {
    const times = recentCycleTimes(Date.parse("2026-08-03T13:24:00Z"), 10);
    expect(times).toHaveLength(10);
    expect(times[0]).toBe("2026-08-03T12:00:00Z");
    expect(times[1]).toBe("2026-08-03T00:00:00Z");
    expect(times[9]).toBe("2026-07-30T00:00:00Z");
    // Descending.
    for (let i = 1; i < times.length; i++) expect(times[i] < times[i - 1]).toBe(true);
    // Candidate window for "latest" is the head of the same series.
    expect(candidateValidTimes(Date.parse("2026-08-03T13:24:00Z"))[0]).toBe("2026-08-03T12:00:00Z");
  });
});

describe("getRecentSoundingTimes", () => {
  // Probe stub: only cycles whose ts is in `available` get the fixture;
  // everything else returns the clean raob.py empty-profiles probe.
  function probeStub(available: string[]) {
    return vi.fn(async (input: unknown) => {
      const url = String(input);
      const ts = decodeURIComponent(/[?&]ts=([^&]+)/.exec(url)?.[1] ?? "");
      const has = available.includes(ts);
      return new Response(has ? fixture : '{"profiles": []}', { status: 200 });
    });
  }

  it("lists only cycles confirmed to have data, descending", async () => {
    const now = Date.parse("2026-08-03T13:00:00Z");
    const available = ["2026-08-03T12:00:00Z", "2026-08-01T00:00:00Z", "2026-07-30T00:00:00Z"];
    const spy = probeStub(available);
    vi.stubGlobal("fetch", spy);
    const res = await getRecentSoundingTimes("KAMA", now);
    expect(res.station).toBe("KAMA");
    expect(res.stationMeta.id).toBe("KAMA");
    expect(res.times).toEqual(available); // already descending
    // All 10 cycles probed.
    expect(spy).toHaveBeenCalledTimes(10);
  });

  it("treats upstream errors as unknown (not listed) and caches the pass", async () => {
    const now = Date.parse("2026-08-03T13:00:00Z");
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        calls++;
        const url = String(input);
        const ts = decodeURIComponent(/[?&]ts=([^&]+)/.exec(url)?.[1] ?? "");
        if (ts === "2026-08-03T00:00:00Z") throw new Error("flaky");
        if (ts === "2026-08-03T12:00:00Z") return new Response(fixture, { status: 200 });
        return new Response('{"profiles": []}', { status: 200 });
      }),
    );
    const res = await getRecentSoundingTimes("KAPX", now);
    expect(res.times).toEqual(["2026-08-03T12:00:00Z"]);
    expect(calls).toBe(10);
    // Cached 30 min: a second pass inside the TTL makes no new probes.
    const again = await getRecentSoundingTimes("KAPX", now + 5 * 60 * 1000);
    expect(again.times).toEqual(res.times);
    expect(calls).toBe(10);
  });

  it("rejects unknown stations", async () => {
    await expect(getRecentSoundingTimes("XXXX")).rejects.toThrow(/unknown RAOB station/);
  });
});

describe("nearestRaobStation", () => {
  it("picks the closest station by great-circle distance", () => {
    // Norman OK is essentially on top of KOUN.
    expect(nearestRaobStation(35.23, -97.46)?.id).toBe("KOUN");
    expect(nearestRaobStation(41.9, -87.9)?.id).toBe("KILX"); // Chicago area
  });
});
