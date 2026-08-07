// Live data plane — all four tRPC feeds per api-contract.md, with refetch
// cadences from live.md ("warnings 30s, ProbSevere 60s, outlooks 10min") and
// freshness reporting into the global fetch bus.

import { useEffect, useMemo, useRef } from 'react';
import type { Feature, FeatureCollection } from 'geojson';
import { trpc } from '@/providers/trpc';
import { useSpcMcd, useSpcWatchGeometry, useWarnings } from '@/lib/server';
import { CADENCE, reportFetch } from '@/lib/freshness';
import { parseProb } from '@/lib/map-utils';
import { annotatePsTrends } from '@/lib/ps-trends';

export interface LiveLayers {
  radar: boolean;
  radarOpacity: number; // 0.25–1
  cat: boolean;
  torn: boolean;
  hail: boolean;
  wind: boolean;
  warnings: boolean;
  watches: boolean;
  mcd: boolean;
  probsevere: boolean;
}

export const DEFAULT_LAYERS: LiveLayers = {
  radar: true,
  radarOpacity: 0.75,
  cat: true,
  torn: false,
  hail: false,
  wind: false,
  warnings: true,
  watches: true,
  mcd: true,
  probsevere: true,
};

/** URL layer slugs (live.md: `layers=radar,warn,ps`). */
const URL_SLUGS: Array<[Exclude<keyof LiveLayers, 'radarOpacity'>, string]> = [
  ['radar', 'radar'],
  ['cat', 'cat'],
  ['torn', 'torn'],
  ['hail', 'hail'],
  ['wind', 'wind'],
  ['warnings', 'warn'],
  ['watches', 'watch'],
  ['mcd', 'mcd'],
  ['probsevere', 'ps'],
];

export function layersToSlugs(layers: LiveLayers): string[] {
  return URL_SLUGS.filter(([k]) => layers[k]).map(([, slug]) => slug);
}

export function layersFromSlugs(slugs: string[] | null): LiveLayers {
  if (!slugs) return DEFAULT_LAYERS;
  const next = { ...DEFAULT_LAYERS };
  for (const [key, slug] of URL_SLUGS) {
    next[key] = slugs.includes(slug);
  }
  return next;
}

function toFeatureCollection(features: unknown): FeatureCollection {
  const list = Array.isArray(features) ? (features as Feature[]) : [];
  return {
    type: 'FeatureCollection',
    // api-contract.md: zone-based products carry geometry:null — skip them.
    features: list.filter((f) => f != null && f.geometry != null),
  };
}

export interface LiveData {
  catFc: FeatureCollection | null;
  catFetchedAt: string | null;
  catStale: boolean;
  tornFc: FeatureCollection | null;
  hailFc: FeatureCollection | null;
  windFc: FeatureCollection | null;
  warningsFc: FeatureCollection;
  tornadoWarnings: Feature[];
  warningsFetchedAt: string | null;
  warningsStale: boolean;
  warningsDown: boolean;
  watchesFc: FeatureCollection;
  watchesFetchedAt: string | null;
  watchesStale: boolean;
  mcdFc: FeatureCollection;
  mcdFetchedAt: string | null;
  mcdStale: boolean;
  psFc: FeatureCollection | null;
  psFetchedAt: string | null;
  psStale: boolean;
  /** True once the warnings feed has answered at least once. */
  warningsLoaded: boolean;
}

export function useLiveData(layers: LiveLayers, day: 1 | 2 | 3 = 1): LiveData {
  // The categorical layer follows the Day 1/2/3 selector (spec B3); the
  // torn/hail/wind probability layers are day-1-only SPC products.
  const catQ = trpc.weather.spcOutlook.useQuery(
    { day, type: 'cat' },
    { refetchInterval: 600_000, retry: 1 },
  );
  const tornQ = trpc.weather.spcOutlook.useQuery(
    { day: 1, type: 'torn' },
    { refetchInterval: 600_000, retry: 1, enabled: layers.torn && day === 1 },
  );
  const hailQ = trpc.weather.spcOutlook.useQuery(
    { day: 1, type: 'hail' },
    { refetchInterval: 600_000, retry: 1, enabled: layers.hail && day === 1 },
  );
  const windQ = trpc.weather.spcOutlook.useQuery(
    { day: 1, type: 'wind' },
    { refetchInterval: 600_000, retry: 1, enabled: layers.wind && day === 1 },
  );

  // One curated national warnings feed (Tornado/Svr/FlashFlood/… — see
  // WARNING_EVENTS in contracts), with zone-based (geometry:null) entries
  // joined to UGC zone polygons server-side. Replaces the old two-event
  // queries that missed every other warning product.
  const warningsQ = useWarnings();

  // Watch polygons come from the SPC ActiveWW.kmz geometry feed (the NWS
  // alert feed is zone-based with geometry:null and can never render on the
  // map). Zero active watches → empty FeatureCollection, no error state.
  const watchGeomQ = useSpcWatchGeometry();

  // SPC Mesoscale Discussions (IEM proxy). Empty FC is the normal state.
  const mcdQ = useSpcMcd();

  const psQ = trpc.weather.probSevere.useQuery(undefined, {
    refetchInterval: 60_000,
    retry: 1,
  });

  // ProbSevere trend tracking (spec B4): previous successful snapshot, joined
  // by storm ID. Identity-keyed cache so re-renders never re-run the join
  // (which would zero out the deltas).
  const prevPsRef = useRef<FeatureCollection | null>(null);
  const psCacheRef = useRef<{ input: unknown; out: FeatureCollection | null }>({
    input: null,
    out: null,
  });

  // Report fetch activity so the header global clock reflects Live traffic.
  useEffect(() => {
    if (catQ.data) {
      reportFetch({
        source: 'SPC OUTLOOK',
        at: new Date(catQ.data.fetchedAt).getTime(),
        cadenceSec: CADENCE.spcOutlook,
        stale: catQ.data.stale,
      });
    }
  }, [catQ.data]);
  useEffect(() => {
    if (warningsQ.data) {
      reportFetch({
        source: 'NWS ALERTS',
        at: new Date(warningsQ.data.fetchedAt).getTime(),
        cadenceSec: CADENCE.nwsAlerts,
        stale: warningsQ.data.stale,
      });
    }
  }, [warningsQ.data]);
  useEffect(() => {
    if (watchGeomQ.data) {
      reportFetch({
        source: 'SPC WATCH',
        at: new Date(watchGeomQ.data.fetchedAt).getTime(),
        cadenceSec: CADENCE.spcWatch,
        stale: watchGeomQ.data.stale,
      });
    }
  }, [watchGeomQ.data]);
  useEffect(() => {
    if (mcdQ.data) {
      reportFetch({
        source: 'SPC MCD',
        at: new Date(mcdQ.data.fetchedAt).getTime(),
        cadenceSec: CADENCE.spcOutlook,
        stale: mcdQ.data.stale,
      });
    }
  }, [mcdQ.data]);
  useEffect(() => {
    if (psQ.data) {
      reportFetch({
        source: 'PROBSEVERE',
        at: new Date(psQ.data.fetchedAt).getTime(),
        cadenceSec: CADENCE.probSevere,
        stale: psQ.data.stale,
      });
    }
  }, [psQ.data]);

  return useMemo<LiveData>(() => {
    // Zone-joined warnings carry geometry server-side; toFeatureCollection
    // still drops any that could not be joined (they render nowhere but stay
    // in the alert drawer counts upstream).
    const warningsFc = toFeatureCollection(warningsQ.data?.features);
    const tornadoWarnings = warningsFc.features.filter(
      (f) => f.properties?.event === 'Tornado Warning',
    );

    // SPC MCDs: pre-compute the centered label (MD number) so the map symbol
    // layer is a plain property read. Property names vary across IEM
    // payloads — coalesce generously.
    const mcdFc: FeatureCollection = mcdQ.data
      ? {
          type: 'FeatureCollection',
          features: toFeatureCollection(mcdQ.data.geojson.features).features.map((f) => {
            const p = (f.properties ?? {}) as Record<string, unknown>;
            const num = p.num ?? p.NUM ?? p.discussion_num ?? p.number;
            const label =
              typeof p.__label === 'string'
                ? p.__label
                : num != null && num !== ''
                  ? `MD ${num}`
                  : 'MCD';
            return { ...f, properties: { ...p, __label: label } };
          }),
        }
      : { type: 'FeatureCollection', features: [] };

    // ProbSevere: pre-compute parsed probability + ramp color per feature so
    // MapLibre paint can stay simple property reads, plus scan-to-scan trend
    // deltas (__dTor/__dSev/__dWind/__dHail, __trend, __trendGlyph) joined by
    // storm ID against the previous snapshot (spec B4). Guards handle "N/A".
    // On top of that: __p (ProbSevere with ProbTor fallback) drives the
    // fill/label ramps, and __show filters sub-10% objects by default.
    let psFc: FeatureCollection | null = null;
    if (psQ.data) {
      if (psCacheRef.current.input === psQ.data) {
        psFc = psCacheRef.current.out;
      } else {
        const base = toFeatureCollection(psQ.data.geojson.features);
        const annotated = annotatePsTrends(prevPsRef.current, base);
        psFc = {
          type: 'FeatureCollection',
          features: annotated.features.map((f) => {
            const props = { ...(f.properties ?? {}) } as Record<string, unknown>;
            const pt = typeof props.__pt === 'number' ? props.__pt : null;
            const p = parseProb(props.ProbSevere) ?? pt;
            props.__p = p;
            props.__show = (p ?? 0) >= 10;
            return { ...f, properties: props };
          }),
        };
        prevPsRef.current = psFc;
        psCacheRef.current = { input: psQ.data, out: psFc };
      }
    }

    return {
      catFc: catQ.data ? toFeatureCollection(catQ.data.geojson.features) : null,
      catFetchedAt: catQ.data?.fetchedAt ?? null,
      catStale: catQ.data?.stale ?? false,
      tornFc: tornQ.data ? toFeatureCollection(tornQ.data.geojson.features) : null,
      hailFc: hailQ.data ? toFeatureCollection(hailQ.data.geojson.features) : null,
      windFc: windQ.data ? toFeatureCollection(windQ.data.geojson.features) : null,
      warningsFc,
      tornadoWarnings,
      warningsFetchedAt: warningsQ.data?.fetchedAt ?? null,
      warningsStale: warningsQ.data?.stale ?? false,
      warningsDown: warningsQ.isError || warningsQ.data?.stale === true,
      // Watch parallelograms from the SPC KMZ feed. A failed feed quietly
      // empties the layer (zero active watches is the normal case anyway).
      watchesFc: watchGeomQ.data
        ? toFeatureCollection(watchGeomQ.data.geojson.features)
        : { type: 'FeatureCollection', features: [] },
      watchesFetchedAt: watchGeomQ.data?.fetchedAt ?? null,
      watchesStale: watchGeomQ.data?.stale ?? false,
      mcdFc,
      mcdFetchedAt: mcdQ.data?.fetchedAt ?? null,
      mcdStale: mcdQ.data?.stale ?? false,
      psFc,
      psFetchedAt: psQ.data?.fetchedAt ?? psQ.data?.issuedAt ?? null,
      psStale: psQ.data?.stale ?? false,
      warningsLoaded: warningsQ.isSuccess || warningsQ.isError,
    };
  }, [
    catQ.data,
    tornQ.data,
    hailQ.data,
    windQ.data,
    warningsQ.data,
    watchGeomQ.data,
    mcdQ.data,
    psQ.data,
    warningsQ.isError,
    warningsQ.isSuccess,
  ]);
}
