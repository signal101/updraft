import { describe, expect, it } from "vitest";
import { etagMatches, weakEtag } from "./etag";

describe("weakEtag", () => {
  it("is a weak tag stable for the same key+identity and rolls with either", () => {
    const a = weakEtag("/api/frames/n0q/3/m10m.png", 1_800_000_000_000);
    expect(a).toMatch(/^W\/"[0-9a-f]{24}"$/);
    expect(weakEtag("/api/frames/n0q/3/m10m.png", 1_800_000_000_000)).toBe(a);
    // A re-stored entry (new bucket roll / fresh copy) → new tag.
    expect(weakEtag("/api/frames/n0q/3/m10m.png", 1_800_000_300_000)).not.toBe(a);
    // A different cache key → new tag.
    expect(weakEtag("/api/frames/n0q/4/m10m.png", 1_800_000_000_000)).not.toBe(a);
    // String identities (L2 volume stamps) work too.
    expect(weakEtag("/api/l2/KOHX/ref/1/3/2/4.png", "20260804_1826")).toMatch(/^W\/"/);
  });
});

describe("etagMatches", () => {
  const tag = weakEtag("k", 42);
  it("matches exact, weak-prefixed, list, and wildcard forms", () => {
    expect(etagMatches(tag, tag)).toBe(true);
    expect(etagMatches(tag.replace(/^W\//, ""), tag)).toBe(true); // strong-form compare still weak-matches
    expect(etagMatches(`W/"other", ${tag}`, tag)).toBe(true);
    expect(etagMatches("*", tag)).toBe(true);
  });
  it("rejects missing/foreign tags", () => {
    expect(etagMatches(undefined, tag)).toBe(false);
    expect(etagMatches(null, tag)).toBe(false);
    expect(etagMatches('W/"nope"', tag)).toBe(false);
    expect(etagMatches("", tag)).toBe(false);
  });
});
