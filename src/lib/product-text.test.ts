// updraft — src/lib/product-text.test.ts
// v14 Wave 7: real-product-text fetch — <pre> extraction, outlook graphic
// resolution (post-2026-03-03 PNG naming), session caching, honest errors.

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearProductTextCache,
  extractPreText,
  fetchProductText,
  resolveOutlookGraphicUrl,
} from './product-text';

afterEach(() => {
  clearProductTextCache();
  vi.unstubAllGlobals();
});

const MCD_HTML = `<!DOCTYPE html><html><head><title>MD 1742</title></head><body>
<pre>navigation boilerplate</pre>
<pre>Mesoscale Discussion 1742
NWS Storm Prediction Center Norman OK
0105 PM CDT Thu Aug 06 2026

Areas affected...Southern Alabama...the western Florida Panhandle

Concerning...Severe potential... Watch unlikely

Valid 061805Z - 062000Z

SUMMARY...A few strong storms may produce gusty winds &amp; small hail.
</pre></body></html>`;

describe('extractPreText', () => {
  it('returns the longest <pre> block, entity-decoded and trimmed', () => {
    const text = extractPreText(MCD_HTML);
    expect(text).toContain('Mesoscale Discussion 1742');
    expect(text).toContain('gusty winds & small hail');
    expect(text).not.toContain('navigation boilerplate');
    expect(text?.startsWith('Mesoscale Discussion 1742')).toBe(true);
  });
  it('returns null when the page has no <pre>', () => {
    expect(extractPreText('<html><body>oops</body></html>')).toBeNull();
  });
  it('strips stray tags inside the pre', () => {
    expect(extractPreText('<pre>abc <a href="x">link</a> def</pre>')).toBe('abc link def');
  });
});

describe('resolveOutlookGraphicUrl', () => {
  it('prefers the graphic the page itself embeds (current issue)', () => {
    const html = `<img src="day1otlk_1630.png"> Valid 061200Z - 071200Z`;
    expect(resolveOutlookGraphicUrl(html, 1)).toBe(
      'https://www.spc.noaa.gov/products/outlook/day1otlk_1630.png',
    );
  });
  it('falls back to the Valid-line HHMM when no img is present', () => {
    const html = `Day 2 Convective Outlook\nValid 070600Z - 080600Z`;
    expect(resolveOutlookGraphicUrl(html, 2)).toBe(
      'https://www.spc.noaa.gov/products/outlook/day2otlk_0600.png',
    );
  });
  it('never emits a .gif (SPC switched to PNG 2026-03-03)', () => {
    const url = resolveOutlookGraphicUrl('Valid 061630Z - 071200Z', 1);
    expect(url).toMatch(/\.png$/);
  });
  it('gives up cleanly when nothing is derivable', () => {
    expect(resolveOutlookGraphicUrl('<html>nothing</html>', 3)).toBeUndefined();
  });
});

describe('fetchProductText', () => {
  function stubFetch(body: string, init: { status?: number; contentType?: string } = {}) {
    const fn = vi.fn(async () => new Response(body, {
      status: init.status ?? 200,
      headers: { 'content-type': init.contentType ?? 'text/html' },
    }));
    vi.stubGlobal('fetch', fn);
    return fn;
  }

  /** Direct fetch fails (network); the same-origin fallback is stubbed to
   * succeed/fail per `proxy`. Returns the fetch mock for call inspection. */
  function stubFallbackScenario(proxy: { ok: boolean; text?: string; graphicUrl?: string; error?: string }) {
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/product-text')) {
        if (!proxy.ok) {
          return new Response(JSON.stringify({ status: 'error', error: proxy.error ?? 'upstream down' }), {
            status: 502,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({ status: 'ok', text: proxy.text ?? '', graphicUrl: proxy.graphicUrl }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error('Failed to fetch');
    });
    vi.stubGlobal('fetch', fn);
    return fn;
  }

  it('extracts the <pre> body from an SPC HTML page', async () => {
    stubFetch(MCD_HTML);
    const r = await fetchProductText({
      type: 'fetch',
      title: 'Mesoscale Discussion 1742',
      url: 'https://www.spc.noaa.gov/products/md/md1742.html',
      graphicUrl: 'https://www.spc.noaa.gov/products/md/mcd1742.png',
    });
    expect(r.status).toBe('ok');
    expect(r.text).toContain('Mesoscale Discussion 1742');
    expect(r.graphicUrl).toBe('https://www.spc.noaa.gov/products/md/mcd1742.png'); // spec passthrough
  });

  it('resolves the outlook graphic from the page when the spec has none', async () => {
    stubFetch(`<img src="day1otlk_1630.png"><pre>Day 1 Convective Outlook\nValid 061630Z - 071200Z\nSUMMARY...</pre>`);
    const r = await fetchProductText({
      type: 'fetch',
      title: 'Day 1 Convective Outlook',
      url: 'https://www.spc.noaa.gov/products/outlook/day1otlk.html',
    });
    expect(r.status).toBe('ok');
    expect(r.graphicUrl).toBe('https://www.spc.noaa.gov/products/outlook/day1otlk_1630.png');
  });

  it('treats text/plain bodies (IEM nwstext) as the product itself', async () => {
    stubFetch('URGENT - IMMEDIATE BROADCAST REQUESTED\nSevere Weather Statement\nNWS Mobile AL', {
      contentType: 'text/plain; charset=utf-8',
    });
    const r = await fetchProductText({
      type: 'fetch',
      title: 'Special Weather Statement',
      url: 'https://mesonet.agron.iastate.edu/api/1/nwstext/202608062130-KMOB-ALZSPS-001',
    });
    expect(r.status).toBe('ok');
    expect(r.text).toContain('Severe Weather Statement');
  });

  it('session-caches per URL and dedups in-flight fetches', async () => {
    const fn = stubFetch(MCD_HTML);
    const spec = { type: 'fetch' as const, title: 'MD', url: 'https://www.spc.noaa.gov/products/md/md1742.html' };
    const [a, b] = await Promise.all([fetchProductText(spec), fetchProductText(spec)]);
    const c = await fetchProductText(spec);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(a.text).toBe(b.text);
    expect(c.text).toBe(a.text);
  });

  it('reports HTTP failures honestly and does not cache them', async () => {
    // Direct AND fallback both 404 — error must still name the 404, and the
    // failure must not be cached (next open retries both paths live).
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/product-text')) {
        return new Response(JSON.stringify({ status: 'error', error: 'The product page no longer exists (HTTP 404).' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fn);
    const spec = { type: 'fetch' as const, title: 'MD', url: 'https://www.spc.noaa.gov/products/md/md9999.html' };
    const r = await fetchProductText(spec);
    expect(r.status).toBe('error');
    expect(r.error).toContain('404');
    await fetchProductText(spec);
    expect(fn).toHaveBeenCalledTimes(4); // 2 paths × 2 opens — failures are retried, not cached
  });

  it('reports network failures honestly when both paths fail', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('Failed to fetch');
    }));
    const r = await fetchProductText({ type: 'fetch', title: 'MD', url: 'https://x.example/p.html' });
    expect(r.status).toBe('error');
    expect(r.error).toContain('Failed to fetch');
  });

  it('reports unparseable pages honestly', async () => {
    stubFetch('<html><body>redesign without pre</body></html>');
    const r = await fetchProductText({ type: 'fetch', title: 'MD', url: 'https://www.spc.noaa.gov/products/md/md0001.html' });
    expect(r.status).toBe('error');
    expect(r.error).toContain('no text body');
  });

  it('falls back to the same-origin proxy when the direct fetch fails', async () => {
    stubFallbackScenario({ ok: true, text: 'Mesoscale Discussion 1742\nNWS Storm Prediction Center' });
    const r = await fetchProductText({
      type: 'fetch',
      title: 'Mesoscale Discussion 1742',
      url: 'https://www.spc.noaa.gov/products/md/md1742.html',
      graphicUrl: 'https://www.spc.noaa.gov/products/md/mcd1742.png',
    });
    expect(r.status).toBe('ok');
    expect(r.text).toContain('Mesoscale Discussion 1742');
    expect(r.graphicUrl).toBe('https://www.spc.noaa.gov/products/md/mcd1742.png'); // spec passthrough
  });

  it('uses the proxy-resolved outlook graphic when the spec has none', async () => {
    stubFallbackScenario({
      ok: true,
      text: 'Day 1 Convective Outlook\nValid 061630Z - 071200Z',
      graphicUrl: 'https://www.spc.noaa.gov/products/outlook/day1otlk_1630.png',
    });
    const r = await fetchProductText({
      type: 'fetch',
      title: 'Day 1 Convective Outlook',
      url: 'https://www.spc.noaa.gov/products/outlook/day1otlk.html',
    });
    expect(r.status).toBe('ok');
    expect(r.graphicUrl).toBe('https://www.spc.noaa.gov/products/outlook/day1otlk_1630.png');
  });

  it('surfaces both errors when direct and fallback both fail', async () => {
    stubFallbackScenario({ ok: false, error: 'upstream down' });
    const r = await fetchProductText({
      type: 'fetch',
      title: 'MD',
      url: 'https://www.spc.noaa.gov/products/md/md1742.html',
    });
    expect(r.status).toBe('error');
    expect(r.error).toContain('Failed to fetch'); // direct
    expect(r.error).toContain('upstream down'); // fallback
  });
});
