// Site tile verdict hook (v11 Wave 2C) — gives single-site radar selections
// honest feedback. On every site/product change (and each 2-min refresh
// tick) it samples the 3×3 z7 tiles around the site and classifies the
// result with the pure site-tiles helpers:
//   loading → tiles in flight
//   ok      → echo-bearing tiles present
//   empty   → >90% of OK tiles match IEM's ~334 B empty signature
//             ("NO ECHOES IN RANGE — clear air or site down")
//   error   → majority of tiles failed ("SITE DATA UNAVAILABLE")
// Verdicts are cached per site+product so flipping back to a site doesn't
// re-sample before the next refresh tick.

import { useEffect, useRef, useState } from 'react';
import { siteById } from '@/lib/radar';
import type { RadarSource } from '@/lib/radar';
import { siteSampleTileUrls, verdictFromSamples } from '@/lib/site-tiles';
import type { SiteTileVerdict } from '@/lib/site-tiles';

export type SiteTileState = 'idle' | 'loading' | SiteTileVerdict;

const verdictCache = new Map<string, { verdict: SiteTileVerdict; tick: number }>();

export function useSiteTileVerdict(radar: RadarSource, tick: number): SiteTileState {
  const [state, setState] = useState<SiteTileState>('idle');
  const reqRef = useRef(0);

  useEffect(() => {
    if (radar.kind !== 'site') {
      setState('idle');
      return;
    }
    const key = `${radar.site}:${radar.product}`;
    // A cached verdict serves instantly; a refresh tick forces a re-check.
    const cached = verdictCache.get(key);
    if (cached && cached.tick === tick) {
      setState(cached.verdict);
      return;
    }
    const site = siteById(radar.site);
    if (!site) {
      setState('error');
      return;
    }
    const req = ++reqRef.current;
    setState('loading');
    const urls = siteSampleTileUrls(site, radar.product);
    let cancelled = false;
    void Promise.all(
      urls.map(async (u) => {
        try {
          const res = await fetch(u, { signal: AbortSignal.timeout(10_000) });
          if (!res.ok) return { ok: false, bytes: 0 };
          const buf = await res.arrayBuffer();
          return { ok: true, bytes: buf.byteLength };
        } catch {
          return { ok: false, bytes: 0 };
        }
      }),
    ).then((samples) => {
      if (cancelled || reqRef.current !== req) return;
      const verdict = verdictFromSamples(samples);
      verdictCache.set(key, { verdict, tick });
      setState(verdict);
    });
    return () => {
      cancelled = true;
    };
  }, [radar, tick]);

  return state;
}
