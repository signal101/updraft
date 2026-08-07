import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractPreText,
  getProductText,
  resetProductTextCacheForTests,
  resolveOutlookGraphicUrl,
  validateProductTextUrl,
} from "./producttext";

afterEach(() => {
  vi.unstubAllGlobals();
  resetProductTextCacheForTests();
});

const MCD_HTML = `<!DOCTYPE html><html><head><title>MD 1742</title></head><body>
<pre>navigation boilerplate</pre>
<pre>Mesoscale Discussion 1742
NWS Storm Prediction Center Norman OK
0105 PM CDT Thu Aug 06 2026

SUMMARY...A few strong storms may produce gusty winds &amp; small hail.
</pre></body></html>`;

describe("validateProductTextUrl", () => {
  it("accepts allowlisted https hosts", () => {
    expect(validateProductTextUrl("https://www.spc.noaa.gov/products/md/md1742.html")?.hostname).toBe("www.spc.noaa.gov");
    expect(validateProductTextUrl("https://spc.noaa.gov/products/outlook/day1otlk.html")).not.toBeNull();
    expect(validateProductTextUrl("https://mesonet.agron.iastate.edu/api/1/nwstext/abc")).not.toBeNull();
  });
  it("rejects everything else", () => {
    expect(validateProductTextUrl(null)).toBeNull();
    expect(validateProductTextUrl("")).toBeNull();
    expect(validateProductTextUrl("not a url")).toBeNull();
    expect(validateProductTextUrl("http://www.spc.noaa.gov/products/md/md1742.html")).toBeNull(); // https only
    expect(validateProductTextUrl("https://evil.example.com/md1742.html")).toBeNull();
    expect(validateProductTextUrl("https://www.spc.noaa.gov.evil.com/x")).toBeNull(); // suffix spoof
    expect(validateProductTextUrl("https://user:pass@www.spc.noaa.gov/x")).toBeNull(); // userinfo
    expect(validateProductTextUrl("https://www.spc.noaa.gov:8443/x")).toBeNull(); // odd port
  });
});

describe("extractPreText / resolveOutlookGraphicUrl", () => {
  it("returns the longest <pre> block, entity-decoded", () => {
    const text = extractPreText(MCD_HTML);
    expect(text).toContain("Mesoscale Discussion 1742");
    expect(text).toContain("gusty winds & small hail");
    expect(text).not.toContain("navigation boilerplate");
  });
  it("resolves the current outlook graphic from the embedded img", () => {
    expect(resolveOutlookGraphicUrl(`<img src="day1otlk_1630.png">`, 1)).toBe(
      "https://www.spc.noaa.gov/products/outlook/day1otlk_1630.png",
    );
  });
});

describe("getProductText", () => {
  it("extracts <pre> text from an allowlisted HTML page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(MCD_HTML, { status: 200, headers: { "content-type": "text/html" } })));
    const out = await getProductText(new URL("https://www.spc.noaa.gov/products/md/md1742.html"));
    expect(out.httpStatus).toBe(200);
    expect(out.payload.status).toBe("ok");
    expect(out.payload.text).toContain("Mesoscale Discussion 1742");
  });
  it("passes text/plain bodies through as the product", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Severe Weather Statement\nNWS Mobile AL", { status: 200, headers: { "content-type": "text/plain" } })));
    const out = await getProductText(new URL("https://mesonet.agron.iastate.edu/api/1/nwstext/abc"));
    expect(out.payload.status).toBe("ok");
    expect(out.payload.text).toContain("Severe Weather Statement");
  });
  it("maps upstream 404 to 404 and never caches it", async () => {
    const fn = vi.fn(async () => new Response("nope", { status: 404 }));
    vi.stubGlobal("fetch", fn);
    const url = new URL("https://www.spc.noaa.gov/products/md/md9999.html");
    const a = await getProductText(url);
    expect(a.httpStatus).toBe(404);
    await getProductText(url);
    expect(fn).toHaveBeenCalledTimes(2); // not cached
  });
  it("maps network failure to 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom"); }));
    const out = await getProductText(new URL("https://www.spc.noaa.gov/products/md/md1742.html"));
    expect(out.httpStatus).toBe(502);
    expect(out.payload.status).toBe("error");
  });
  it("caches successful extractions", async () => {
    const fn = vi.fn(async () => new Response(MCD_HTML, { status: 200, headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fn);
    const url = new URL("https://www.spc.noaa.gov/products/md/md1742.html");
    const a = await getProductText(url);
    const b = await getProductText(url);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(a.cache).toBe("miss");
    expect(b.cache).toBe("hit");
  });
});
