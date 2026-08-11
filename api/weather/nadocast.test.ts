import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discoverLatestRun,
  getNadocastImage,
  imageUpstreamUrl,
  parseRunDirs,
  parseWindows,
  resetNadocastCacheForTests,
  runFileTokens,
  validateImageParams,
} from "./nadocast";

// Matches the live miniserve output (absolute hrefs, verified 2026-08-07).
const DAY_LISTING = `<html><body>
<a href="/202608/20260807/t0z/">t0z/</a> <a href="/202608/20260807/t12z/">t12z/</a> <a href="/202608/20260807/t18z/">t18z/</a>
</body></html>`;

const RUN_LISTING = `<html><body>
<a href="nadocast_2022_models_conus_tornado_20260807_t12z_f02-23.png">…</a>
<a href="nadocast_2022_models_conus_tornado_20260807_t12z_f24-47.png">…</a>
<a href="nadocast_2022_models_conus_sig_tornado_20260807_t12z_f02-23.png">…</a>
<a href="nadocast_2024_preliminary_models_conus_tornado_20260807_t12z_f02-23.png">…</a>
<a href="nadocast_2022_models_conus_tornado_20260807_t12z_f02-23.grib2">…</a>
</body></html>`;

afterEach(() => {
  vi.unstubAllGlobals();
  resetNadocastCacheForTests();
});

describe("parseRunDirs / parseWindows", () => {
  it("parses run directory names from absolute miniserve hrefs", () => {
    expect(parseRunDirs(DAY_LISTING).sort()).toEqual(["t0z", "t12z", "t18z"]);
  });
  it("also parses relative hrefs", () => {
    expect(parseRunDirs(`<a href="t14z/">t14z/</a>`)).toEqual(["t14z"]);
  });
  it("parses only the requested model+field png windows", () => {
    expect(parseWindows(RUN_LISTING, "2022_models", "tornado", "20260807", "t12z")).toEqual(["02-23", "24-47"]);
    expect(parseWindows(RUN_LISTING, "2022_models", "sig_tornado", "20260807", "t12z")).toEqual(["02-23"]);
    expect(parseWindows(RUN_LISTING, "2024_preliminary_models", "tornado", "20260807", "t12z")).toEqual(["02-23"]);
  });
  it("matches the zero-padded file token inside an unpadded run dir (t0z dir → t00z files)", () => {
    // Verified live 2026-08-10: /202608/20260810/t0z/ holds
    // nadocast_2022_models_conus_tornado_20260810_t00z_f12-35.png.
    const html = `<a href="nadocast_2022_models_conus_tornado_20260810_t00z_f12-35.png">x</a>`;
    expect(parseWindows(html, "2022_models", "tornado", "20260810", "t0z")).toEqual(["12-35"]);
  });
});

describe("runFileTokens", () => {
  it("zero-pads single-digit hours, padded spelling first", () => {
    expect(runFileTokens("t0z")).toEqual(["t00z", "t0z"]);
    expect(runFileTokens("t4z")).toEqual(["t04z", "t4z"]);
  });
  it("leaves two-digit runs alone", () => {
    expect(runFileTokens("t12z")).toEqual(["t12z"]);
    expect(runFileTokens("t18z")).toEqual(["t18z"]);
  });
});

describe("validateImageParams", () => {
  const good = { date: "20260807", run: "t12z", model: "2022_models", field: "tornado", win: "02-23" };
  it("accepts the canonical request", () => {
    expect(validateImageParams(good)).toEqual(good);
  });
  it("rejects path traversal, unknown models/fields, and junk", () => {
    expect(validateImageParams({ ...good, date: "../../etc" })).toBeNull();
    expect(validateImageParams({ ...good, run: "t12z/../../" })).toBeNull();
    expect(validateImageParams({ ...good, model: "2023_models" })).toBeNull();
    expect(validateImageParams({ ...good, field: "tornado_life_risk" })).toBeNull();
    expect(validateImageParams({ ...good, win: "2-23" })).toBeNull();
    expect(validateImageParams({})).toBeNull();
  });
});

describe("imageUpstreamUrl", () => {
  it("builds the verified data.nadocast.com path", () => {
    expect(
      imageUpstreamUrl({ date: "20260806", run: "t12z", model: "2022_models", field: "tornado", win: "02-23" }),
    ).toBe(
      "http://data.nadocast.com/202608/20260806/t12z/nadocast_2022_models_conus_tornado_20260806_t12z_f02-23.png",
    );
  });
  it("zero-pads the file token for single-digit run dirs (t0z → t00z)", () => {
    expect(
      imageUpstreamUrl({ date: "20260810", run: "t0z", model: "2022_models", field: "tornado", win: "12-35" }),
    ).toBe(
      "http://data.nadocast.com/202608/20260810/t0z/nadocast_2022_models_conus_tornado_20260810_t00z_f12-35.png",
    );
  });
});

describe("discoverLatestRun", () => {
  const NOW = new Date(Date.UTC(2026, 7, 7, 15, 0, 0));
  it("prefers today's 12Z run when listed", async () => {
    const fetchText = async (url: string) => {
      if (url.endsWith("/20260807/")) return DAY_LISTING;
      if (url.endsWith("/t12z/")) return RUN_LISTING;
      return null;
    };
    const m = await discoverLatestRun(NOW, fetchText);
    expect(m).toMatchObject({ ok: true, date: "20260807", run: "t12z", windows: ["02-23", "24-47"] });
    expect(m?.models).toContain("2024_preliminary_models");
    expect(m?.fields).toContain("sig_wind");
  });
  it("collects every listed run with its OWN window list (run picker)", async () => {
    // Mirrors the live 2026-08-10 archive: 12Z carries f02-23+f24-47, 0Z
    // carries f12-35 only (zero-padded file token), 18Z carries f02-17.
    const fetchText = async (url: string) => {
      if (url.endsWith("/20260807/")) return DAY_LISTING;
      if (url.endsWith("/t12z/")) return RUN_LISTING;
      if (url.endsWith("/t0z/"))
        return `<a href="nadocast_2022_models_conus_tornado_20260807_t00z_f12-35.png">x</a>`;
      if (url.endsWith("/t18z/"))
        return `<a href="nadocast_2022_models_conus_tornado_20260807_t18z_f02-17.png">x</a>`;
      return null;
    };
    const m = await discoverLatestRun(NOW, fetchText);
    expect(m?.run).toBe("t12z"); // priority-first entry stays the default
    expect(m?.runs).toEqual([
      { run: "t12z", windows: ["02-23", "24-47"] },
      { run: "t0z", windows: ["12-35"] },
      { run: "t18z", windows: ["02-17"] },
    ]);
  });
  it("falls back to yesterday when today has no runs yet", async () => {
    const fetchText = async (url: string) => {
      if (url.endsWith("/20260807/")) return `<html>no runs yet</html>`;
      if (url.endsWith("/20260806/")) return `<a href="t0z/">t0z/</a>`;
      if (url.endsWith("/t0z/"))
        return `<a href="nadocast_2022_models_conus_tornado_20260806_t0z_f02-23.png">x</a>`;
      return null;
    };
    const m = await discoverLatestRun(NOW, fetchText);
    expect(m).toMatchObject({ ok: true, date: "20260806", run: "t0z", windows: ["02-23"] });
  });
  it("returns null honestly when the archive is unreachable", async () => {
    expect(await discoverLatestRun(NOW, async () => null)).toBeNull();
  });
});

describe("getNadocastImage", () => {
  const params = { date: "20260807", run: "t12z", model: "2022_models", field: "hail", win: "02-23" };
  it("proxies PNG bytes and caches immutably", async () => {
    const spy = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    const a = await getNadocastImage(params);
    expect(a.status).toBe(200);
    expect(a.cache).toBe("miss");
    const b = await getNadocastImage(params);
    expect(b.cache).toBe("hit");
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it("maps upstream 404 to 404 (product not published for this run)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect((await getNadocastImage(params)).status).toBe(404);
  });
  it("probes the unpadded file spelling when the padded token 404s (t0z run)", async () => {
    const p = { date: "20260810", run: "t0z", model: "2022_models", field: "tornado", win: "12-35" };
    const spy = vi.fn(async (input: string | URL | Request) =>
      String(input).includes("_t00z_")
        ? new Response("nf", { status: 404 })
        : new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 }),
    );
    vi.stubGlobal("fetch", spy);
    expect((await getNadocastImage(p)).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it("reports 404 only after every file-token spelling 404s", async () => {
    const p = { date: "20260810", run: "t0z", model: "2022_models", field: "tornado", win: "12-35" };
    const spy = vi.fn(async () => new Response("nf", { status: 404 }));
    vi.stubGlobal("fetch", spy);
    expect((await getNadocastImage(p)).status).toBe(404);
    expect(spy).toHaveBeenCalledTimes(2); // t00z + t0z
  });
  it("maps network failure to 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    expect((await getNadocastImage(params)).status).toBe(502);
  });
});
