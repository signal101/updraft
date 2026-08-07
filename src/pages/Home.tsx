import { Fragment, createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { motion, useReducedMotion } from 'framer-motion';
import DataPanel from '@/components/DataPanel';
import FreshnessChip from '@/components/FreshnessChip';
import ThreatBadge from '@/components/ThreatBadge';
import { useExplain } from '@/components/ExplainDrawer';
import { useLocationModal } from '@/components/LocationModal';
import { useSavedLocation } from '@/hooks/useSavedLocation';
import { useFetchReports } from '@/hooks/useFetchReports';
import { getPointForecast, getLatestObservation, conditionKind, OutsideCoverageError } from '@/lib/nws';
import type { NwsPointForecast, NwsObservation } from '@/lib/nws';
import { CONUS_FALLBACK, requestGeolocation } from '@/lib/location';
import { dedupeAlerts } from '@/lib/alerts';
import { pointInGeometry } from '@/lib/geo';
import { SPC_CAT_COLORS } from '@/lib/map-utils';
import DailyStrip from '@/components/home/DailyStrip';
import ConditionGlyph from '@/components/home/ConditionGlyph';
import { useSpcOutlook, useSpcWatches, useAlerts } from '@/lib/server';
import type { SpcOutlookResponse, SpcOutlookFeature, SpcWatchesResponse, AlertsResponse } from '@/lib/server';
import { reportFetch, computeFreshness, CADENCE } from '@/lib/freshness';
import { formatUtcTime, formatWind, parseMph, relativeTime } from '@/lib/format';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/utils';

// Home (home.md): hero instrument readout · today's severe threat · hourly
// strip + local alerts · learn teaser · trust bar.
//
// Server feeds (SPC outlook, SPC watches, NWS alerts) come from the tRPC
// hooks in src/lib/server.ts; NWS forecast stays browser-direct (contract).
// Error/empty responses keep the designed quiet/degraded states — panels
// never go blank.

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

// ---------------------------------------------------------------- location

interface LocState {
  name: string;
  lat: number;
  lon: number;
  isFallback: boolean;
  viaGeolocation: boolean;
}

function useResolvedLocation(): LocState {
  const saved = useSavedLocation();
  const [geo, setGeo] = useState<LocState | null>(null);

  useEffect(() => {
    if (saved) return; // explicit choice wins
    let cancelled = false;
    requestGeolocation(3000)
      .then(async (pos) => {
        if (cancelled) return;
        const { latitude, longitude } = pos.coords;
        // NWS relativeLocation gives a real place name for the fix.
        let name = `${latitude.toFixed(2)}, ${longitude.toFixed(2)}`;
        try {
          const d = await getPointForecast(latitude, longitude);
          const rel = d.point.relativeLocation;
          if (rel) name = `${rel.city}, ${rel.state}`;
        } catch {
          /* keep coordinate name */
        }
        if (!cancelled) setGeo({ name, lat: latitude, lon: longitude, isFallback: false, viaGeolocation: true });
      })
      .catch(() => {
        /* denied/slow — CONUS fallback stays (design: no error toast) */
      });
    return () => {
      cancelled = true;
    };
  }, [saved]);

  if (saved) return { name: saved.name, lat: saved.lat, lon: saved.lon, isFallback: false, viaGeolocation: false };
  if (geo) return geo;
  return { ...CONUS_FALLBACK, isFallback: true, viaGeolocation: false };
}

// ---------------------------------------------------------------- NWS data

function usePointForecast(loc: LocState) {
  const [data, setData] = useState<NwsPointForecast | null>(null);
  const [error, setError] = useState<'outside-coverage' | 'failed' | null>(null);
  const lat = loc.lat;
  const lon = loc.lon;

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getPointForecast(lat, lon)
        .then((d) => {
          if (cancelled) return;
          setData(d);
          setError(null);
          reportFetch({ source: 'NWS FORECAST', at: Date.now(), cadenceSec: CADENCE.nwsForecast });
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setError(e instanceof OutsideCoverageError ? 'outside-coverage' : 'failed');
          reportFetch({ source: 'NWS FORECAST', at: Date.now(), cadenceSec: CADENCE.nwsForecast, stale: true });
        });
    load();
    const id = setInterval(load, 5 * 60_000); // home.md: NWS current/hourly 5m cadence
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [lat, lon]);

  return { data, error };
}

/** Latest observation from the nearest NWS station (spec C4). Fails soft —
 *  null keeps the hero forecast-driven. 5m cadence, matches the nws.ts cache.
 *  State is keyed by point so a location switch never shows the old station. */
function useLatestObservation(loc: LocState): NwsObservation | null {
  const [state, setState] = useState<{ lat: number; lon: number; obs: NwsObservation } | null>(null);
  const lat = loc.lat;
  const lon = loc.lon;
  const isFallback = loc.isFallback;

  useEffect(() => {
    if (isFallback) return;
    let cancelled = false;
    const load = () =>
      getLatestObservation(lat, lon)
        .then((o) => {
          if (cancelled) return;
          setState({ lat, lon, obs: o });
          reportFetch({ source: 'NWS OBS', at: Date.now(), cadenceSec: 300 });
        })
        .catch(() => {
          /* graceful: hero stays forecast-driven, last-good obs kept */
        });
    load();
    const id = setInterval(load, 5 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [lat, lon, isFallback]);

  return !isFallback && state && state.lat === lat && state.lon === lon ? state.obs : null;
}

// ------------------------------------------------- server feeds (live tRPC)

interface ServerState {
  outlook: SpcOutlookResponse | null;
  /** Per-hazard Day-1 probability layers (same feed family as `outlook`). */
  tornOutlook: SpcOutlookResponse | null;
  windOutlook: SpcOutlookResponse | null;
  hailOutlook: SpcOutlookResponse | null;
  watches: SpcWatchesResponse | null;
  alerts: AlertsResponse | null;
  /** SPC outlook/watch feed has no usable data (fetch failing, nothing cached). */
  pending: boolean;
  /** NWS alerts feed has no usable data. */
  alertsPending: boolean;
}

function useServerFeeds(loc: LocState): ServerState {
  const outlookQ = useSpcOutlook('cat');
  const tornQ = useSpcOutlook('torn');
  const windQ = useSpcOutlook('wind');
  const hailQ = useSpcOutlook('hail');
  const watchesQ = useSpcWatches();
  // Point-scoped alerts when a real location is set (home.md §3b); the
  // national firehose only for the CONUS fallback (and it is labeled as such).
  const alertsQ = useAlerts(undefined, loc.isFallback ? undefined : { lat: loc.lat, lon: loc.lon });

  const outlook = outlookQ.data ?? null;
  const watches = watchesQ.data ?? null;
  const alerts = alertsQ.data ?? null;

  // Report to the global fetch bus so the header clock + trust bar light up.
  // Report the server fetchedAt (cache-aware), not the wall clock.
  useEffect(() => {
    if (outlook) {
      reportFetch({
        source: 'SPC OUTLOOK',
        at: Date.parse(outlook.fetchedAt) || Date.now(),
        cadenceSec: CADENCE.spcOutlook,
        stale: outlook.stale,
      });
    }
  }, [outlook]);
  useEffect(() => {
    if (alerts) {
      reportFetch({
        source: 'NWS ALERTS',
        at: Date.parse(alerts.fetchedAt) || Date.now(),
        cadenceSec: CADENCE.nwsAlerts,
        stale: alerts.stale,
      });
    }
  }, [alerts]);

  return {
    outlook,
    tornOutlook: tornQ.data ?? null,
    windOutlook: windQ.data ?? null,
    hailOutlook: hailQ.data ?? null,
    watches,
    alerts,
    // Degraded only when a feed has failed AND has no last-good data to show.
    pending: (outlookQ.isError && !outlook) || (watchesQ.isError && !watches),
    alertsPending: alertsQ.isError && !alerts,
  };
}

// ---------------------------------------------------------------- helpers

function CountUp({ value, suffix = '' }: { value: number; suffix?: string }) {
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const dur = 600;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(eased * value));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return (
    <span className="font-mono-data">
      {display}
      {suffix}
    </span>
  );
}

function WordReveal({ text, className }: { text: string; className?: string }) {
  const reduced = useReducedMotion();
  const words = text.split(' ');
  return (
    <span className={cn('inline-block', className)} aria-label={text}>
      {words.map((w, i) => (
        // Space outside the inline-block span (inside, it collapses; a
        // trapped nbsp renders but makes the whole headline unwrappable).
        <Fragment key={`${w}-${i}`}>
          <motion.span
            aria-hidden
            className="inline-block will-change-transform"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: i * 0.08, ease: EASE }}
          >
            {w}
          </motion.span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </span>
  );
}

function hourLabel(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour: 'numeric' }).replace(' ', '');
}

// ---------------------------------------------------------------- Section 1

function Hero({ loc, forecast, obs }: { loc: LocState; forecast: NwsPointForecast | null; obs: NwsObservation | null }) {
  const { openLocationModal } = useLocationModal();
  const { openExplain } = useExplain();
  const reduced = useReducedMotion();
  const now = useNow(30_000);

  const current = forecast?.hourly?.periods[0] ?? null;
  const daily = forecast?.forecast?.periods ?? [];
  const todayHigh = daily.find((p) => p.isDaytime)?.temperature;
  const tonightLow = daily.find((p) => !p.isDaytime)?.temperature;
  const windMph = parseMph(current?.windSpeed);
  const gustMph = parseMph(current?.windGust);
  const rh = current?.relativeHumidity?.value ?? null;

  // Prefer observed values for the hero readout when the nearest-station obs
  // loaded; forecast-derived values remain the graceful fallback (spec C4).
  const obsWind = obs?.windSpeedMph != null ? formatWind(obs.windDirectionDeg, obs.windSpeedMph, obs.gustMph) : null;
  const heroTempF = obs?.temperatureF ?? current?.temperature ?? null;
  const heroCondition = obs?.textDescription || current?.shortForecast || '';

  const chips: string[] = [];
  if (todayHigh != null) chips.push(`H ${Math.round(todayHigh)}°`);
  if (tonightLow != null) chips.push(`L ${Math.round(tonightLow)}°`);
  if (obsWind != null) {
    chips.push(obsWind === 'CALM' ? 'WIND CALM' : `WIND ${obsWind}`);
  } else if (current && windMph != null) {
    chips.push(
      windMph < 2
        ? 'WIND CALM'
        : `WIND ${current.windDirection} ${Math.round(windMph)}${gustMph && gustMph > windMph ? ` G ${Math.round(gustMph)}` : ''}`,
    );
  }
  if (obs?.dewpointF != null) chips.push(`DEW ${Math.round(obs.dewpointF)}°`);
  const heroRh = obs?.humidityPct ?? rh;
  if (heroRh != null) chips.push(`RH ${Math.round(heroRh)}%`);
  if (forecast?.hourly?.updated) chips.push(`UPDATED ${formatUtcTime(forecast.hourly.updated)}`);

  return (
    <section className="border-b border-line">
      <div className="grid gap-8 py-10 md:min-h-[46vh] md:grid-cols-[3fr_2fr] md:items-center md:py-14">
        {/* Left zone */}
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="label-caps text-ink-3">Current conditions</p>
            <FreshnessChip
              source="NWS"
              lastOk={forecast?.hourly?.updated ?? forecast?.fetchedAt ?? null}
              cadenceSec={CADENCE.nwsForecast}
              affects="local conditions readout"
            />
          </div>

          <button
            type="button"
            onClick={openLocationModal}
            className="mt-3 block cursor-pointer text-left font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 transition-colors duration-150 hover:text-amber md:text-[40px]"
          >
            <WordReveal text={loc.isFallback ? 'United States' : loc.name} />
          </button>

          {loc.isFallback && (
            <div className="mt-2 flex items-center gap-3">
              <span className="text-[14px] text-ink-3">set your location</span>
              <button
                type="button"
                onClick={openLocationModal}
                className="inline-flex h-8 cursor-pointer items-center rounded-chip bg-amber px-3 text-[13px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
              >
                Set location
              </button>
            </div>
          )}

          {/* v10.6: never render a real-looking temperature for the unset
              "United States" fallback — the user didn't choose that place.
              The big readout, obs row, and condition chips only render once
              a location is actually set. */}
          {!loc.isFallback && heroTempF != null ? (
            <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-2">
              <span className="font-serif text-[56px] leading-[1.05] font-semibold tracking-[-0.02em] text-ink-1 md:text-[64px]">
                <CountUp value={Math.round(heroTempF)} suffix="°" />
              </span>
              <p className="pb-2 text-[18px] font-semibold tracking-[-0.005em] text-ink-2 md:text-[20px]">
                {heroCondition}
                {obsWind != null && obsWind !== 'CALM' && obsWind !== '—' ? (
                  <span className="text-ink-3">, wind {obsWind} mph</span>
                ) : (
                  windMph != null &&
                  windMph >= 2 && (
                    <span className="text-ink-3">
                      , {current?.windDirection} wind {Math.round(windMph)} mph
                    </span>
                  )
                )}
              </p>
            </div>
          ) : (
            <p className="mt-4 text-[15px] text-ink-3">
              {loc.isFallback ? 'Local conditions appear here once a location is set.' : 'Loading local conditions…'}
            </p>
          )}

          {!loc.isFallback && obs && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="font-mono text-[12px] text-ink-3">
                OBSERVED {obs.stationId} · {obs.timestamp ? relativeTime(obs.timestamp, now) : '—'}
              </p>
              <FreshnessChip
                source="NWS OBS"
                lastOk={obs.timestamp}
                cadenceSec={3600}
                affects="observed conditions readout (forecast values shown instead)"
              />
            </div>
          )}

          {!loc.isFallback && chips.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {chips.map((c, i) => (
                <motion.span
                  key={c}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
                  animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: 0.15 + i * 0.05, ease: EASE }}
                  className="rounded-full bg-ground-1 px-3 py-1.5 font-mono text-[13px] text-ink-2"
                >
                  {c}
                </motion.span>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              openExplain({
                hookId: 'nws.forecast',
                contextLabel: `TODAY'S WEATHER · ${loc.name.toUpperCase()}`,
                sourceLabel: 'NWS',
                lastOk: forecast?.hourly?.updated ?? null,
                cadenceSec: CADENCE.nwsForecast,
              })
            }
            className="mt-2 -mb-2 inline-flex cursor-pointer items-center gap-1 py-2 text-[13px] text-ink-3 transition-colors duration-150 hover:text-amber"
          >
            Explain: what drives today&apos;s weather <span aria-hidden>→</span>
          </button>
        </div>

        {/* Right zone — threat mini card */}
        <ThreatMiniCard />
      </div>
    </section>
  );
}

function ThreatMiniCard() {
  const server = useServerFeedsContext();
  return (
    <div className="rounded-panel border border-line bg-ground-1 p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="label-caps text-ink-3">Today&apos;s threat</p>
        <FreshnessChip source="SPC" lastOk={server.outlook?.fetchedAt ?? null} cadenceSec={CADENCE.spcOutlook} stale={server.pending || (server.outlook?.stale ?? false)} affects="threat summary" />
      </div>
      {server.pending ? (
        <p className="mt-3 text-[14px] leading-[1.5] text-ink-2">
          National outlook feed is unavailable — the full threat panel below shows its designed degraded state.
        </p>
      ) : (
        <p className="mt-3 text-[14px] leading-[1.5] text-ink-2">See the full severe-weather breakdown below.</p>
      )}
      <a
        href="#threat"
        className="mt-1 -mb-2 inline-flex items-center gap-1 py-2 text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover"
      >
        Today&apos;s severe threat <span aria-hidden>↓</span>
      </a>
    </div>
  );
}

// Tiny module-level bridge so ThreatMiniCard can read server state without prop drilling.
const ServerFeedsContext = createContext<ServerState>({
  outlook: null,
  tornOutlook: null,
  windOutlook: null,
  hailOutlook: null,
  watches: null,
  alerts: null,
  pending: false,
  alertsPending: false,
});
function useServerFeedsContext() {
  return useContext(ServerFeedsContext);
}

// ---------------------------------------------------------------- Section 2

type SpcCat = 'TSTM' | 'MRGL' | 'SLGT' | 'ENH' | 'MDT' | 'HIGH';
const CAT_ORDER: SpcCat[] = ['TSTM', 'MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH'];
const CAT_WORD: Record<SpcCat, string> = {
  TSTM: 'general thunderstorm',
  MRGL: 'Marginal',
  SLGT: 'Slight',
  ENH: 'Enhanced',
  MDT: 'Moderate',
  HIGH: 'High',
};

/** Map an SPC label to a category — handles both schemes seen in the wild:
 *  code-style LABEL ('TSTM'|'MRGL'|'SLGT'|…) and prose LABEL2 ('Marginal Risk'). */
function labelToCat(label: string): SpcCat | null {
  const up = label.toUpperCase();
  for (const c of CAT_ORDER) if (up.includes(c)) return c;
  if (/MARGINAL/.test(up)) return 'MRGL';
  if (/SLIGHT/.test(up)) return 'SLGT';
  if (/ENHANCED/.test(up)) return 'ENH';
  if (/MODERATE/.test(up)) return 'MDT';
  if (/HIGH/.test(up)) return 'HIGH';
  if (/THUNDER/.test(up)) return 'TSTM';
  return null;
}

function featureCat(f: SpcOutlookFeature): SpcCat | null {
  return labelToCat(f.properties.LABEL ?? '') ?? labelToCat(f.properties.LABEL2 ?? '');
}

/** Highest-tier categorical polygon containing the point (SPC tiers nest). */
function catAtPoint(lon: number, lat: number, features: SpcOutlookFeature[]): { cat: SpcCat; label2: string } | null {
  let best: { dn: number; cat: SpcCat; label2: string } | null = null;
  for (const f of features) {
    if (!pointInGeometry(lon, lat, f.geometry)) continue;
    const cat = featureCat(f);
    if (!cat) continue;
    const dn = typeof f.properties.DN === 'number' ? f.properties.DN : 0;
    if (!best || dn > best.dn) best = { dn, cat, label2: f.properties.LABEL2 ?? f.properties.LABEL ?? '' };
  }
  return best ? { cat: best.cat, label2: best.label2 } : null;
}

/** Highest DN (probability %) of any polygon containing the point; null = outside. */
function dnAtPoint(lon: number, lat: number, features: SpcOutlookFeature[]): number | null {
  let best: number | null = null;
  for (const f of features) {
    const dn = f.properties.DN;
    if (typeof dn !== 'number' || !Number.isFinite(dn)) continue;
    if (pointInGeometry(lon, lat, f.geometry)) best = best == null ? dn : Math.max(best, dn);
  }
  return best;
}

/** Highest DN anywhere in the layer (national max readout). */
function maxDn(features: SpcOutlookFeature[]): number | null {
  let best: number | null = null;
  for (const f of features) {
    const dn = f.properties.DN;
    if (typeof dn !== 'number' || !Number.isFinite(dn)) continue;
    best = best == null ? dn : Math.max(best, dn);
  }
  return best;
}

interface HazardReadout {
  key: 'tornado' | 'wind' | 'hail';
  label: string;
  color: string;
  pct: number | null;
}

function HazardReadouts({ values, caption }: { values: HazardReadout[]; caption: string }) {
  return (
    <div>
      <div className="grid grid-cols-3 gap-6">
        {values.map(({ label, color, pct }) => (
          <div key={label}>
            <p className={cn('font-mono text-[24px] leading-[1.2] font-medium', color)}>{pct != null ? `${pct}%` : '—'}</p>
            <p className="label-caps mt-1 text-ink-3">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 font-mono text-[12px] text-ink-3">{caption}</p>
    </div>
  );
}

function ThreatSection({ server, loc }: { server: ServerState; loc: LocState }) {
  const { openExplain } = useExplain();
  const reduced = useReducedMotion();

  // National category maximum from the categorical outlook (contract:
  // DN / LABEL / LABEL2 on cat features). Highest tier wins.
  const cat = useMemo<SpcCat | null>(() => {
    const feats = server.outlook?.geojson.features ?? [];
    let best: SpcCat | null = null;
    for (const f of feats) {
      const c = featureCat(f);
      if (c && (!best || CAT_ORDER.indexOf(c) > CAT_ORDER.indexOf(best))) best = c;
    }
    return best;
  }, [server.outlook]);

  // Threat at your point (spec C5): evaluate the saved point against the
  // already-fetched outlook layers. Null → national summary (fallback loc).
  const point = useMemo(() => {
    if (loc.isFallback) return null;
    const local = catAtPoint(loc.lon, loc.lat, server.outlook?.geojson.features ?? []);
    const values: HazardReadout[] = [
      { key: 'tornado', label: 'TORNADO', color: 'text-tornado', pct: dnAtPoint(loc.lon, loc.lat, server.tornOutlook?.geojson.features ?? []) },
      { key: 'wind', label: 'WIND', color: 'text-wind', pct: dnAtPoint(loc.lon, loc.lat, server.windOutlook?.geojson.features ?? []) },
      { key: 'hail', label: 'HAIL', color: 'text-hail', pct: dnAtPoint(loc.lon, loc.lat, server.hailOutlook?.geojson.features ?? []) },
    ];
    const maxHazard = values.reduce<HazardReadout | null>(
      (best, v) => (v.pct != null && (best == null || (best.pct ?? -1) < v.pct) ? v : best),
      null,
    );
    return { local, values, maxHazard };
  }, [loc.isFallback, loc.lon, loc.lat, server.outlook, server.tornOutlook, server.windOutlook, server.hailOutlook]);

  // National maxima for the fallback (CONUS) readouts.
  const national = useMemo<HazardReadout[]>(
    () => [
      { key: 'tornado', label: 'TORNADO', color: 'text-tornado', pct: maxDn(server.tornOutlook?.geojson.features ?? []) },
      { key: 'wind', label: 'WIND', color: 'text-wind', pct: maxDn(server.windOutlook?.geojson.features ?? []) },
      { key: 'hail', label: 'HAIL', color: 'text-hail', pct: maxDn(server.hailOutlook?.geojson.features ?? []) },
    ],
    [server.tornOutlook, server.windOutlook, server.hailOutlook],
  );

  const torWatches = server.watches?.watches.filter((w) => w.kind === 'tornado').length ?? 0;
  const sevWatches = server.watches?.watches.filter((w) => w.kind === 'severe').length ?? 0;

  return (
    <div id="threat" className="scroll-mt-20 py-12">
      <DataPanel
        title="Today's severe threat"
        freshness={{
          source: 'SPC',
          lastOk: server.outlook?.fetchedAt ?? null,
          cadenceSec: CADENCE.spcOutlook,
          stale: server.pending || (server.outlook?.stale ?? false),
          affects: 'risk category, hazard probabilities, watch counts',
        }}
        headerNote={server.outlook?.valid ? `Outlook valid thru ${formatUtcTime(server.outlook.valid)}` : undefined}
        className="relative overflow-hidden"
      >
        {/* optional texture strip behind header (home.md §2 assets) */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-16 opacity-[0.14] grayscale-[60%]"
          style={{ backgroundImage: 'url(/img/ch08-outlook.jpg)', backgroundSize: 'cover', backgroundPosition: 'center' }}
        />

        {server.pending ? (
          /* degraded state (home.md §2) — frame intact, honest message */
          <div className="relative rounded-chip bg-ground-2 p-5">
            <p className="text-[15px] font-medium text-ink-1">SPC outlook unavailable</p>
            <p className="mt-1 text-[14px] text-ink-2">
              The outlook feed is not responding — Updraft retries automatically and shows the last good issuance when
              one is cached. Watches and warnings, when active, still render from the NWS feed independently.
            </p>
            <div className="mt-3 flex items-center gap-3">
              <FreshnessChip source="SPC" lastOk={null} cadenceSec={CADENCE.spcOutlook} stale />
              <Link to="/status" className="text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover">
                View source status →
              </Link>
            </div>
          </div>
        ) : point ? (
          /* threat at your point (spec C5) — real location set */
          !server.outlook ? (
            /* outlook still loading — honest placeholder, never a void frame */
            <div className="relative rounded-chip bg-ground-2 p-5">
              <p className="text-[15px] font-medium text-ink-1">Loading today&apos;s outlook for your point…</p>
              <p className="mt-1 text-[14px] text-ink-2">
                The SPC Day-1 outlook arrives via Updraft&apos;s server cache — the risk category, hazard probabilities,
                and active-watch counts for {loc.name} appear here as soon as it lands.
              </p>
            </div>
          ) : !point.local || point.local.cat === 'TSTM' ? (
            /* calm state — no organized severe risk at the point */
            <div className="relative rounded-chip p-5 md:p-6" style={{ backgroundColor: 'var(--quiet-bg)' }}>
              <p className="font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
                No organized severe threat today.
              </p>
              <p className="mt-2 max-w-[560px] text-[14px] leading-[1.5] text-ink-2">
                {point.local
                  ? `${loc.name} sits in a general-thunderstorm area — storms are possible, but no organized severe risk is in today's outlook.`
                  : `${loc.name} is outside today's SPC outlook area.`}
                {cat && cat !== 'TSTM' && (
                  <span className="text-ink-3"> Nationally, the outlook tops out at {CAT_WORD[cat]} risk.</span>
                )}
              </p>
              <p className="mt-5 border-t border-line pt-4 font-mono text-[14px] text-ink-2">
                <span className="text-tornado">{torWatches} TORNADO WATCHES</span>
                {' · '}
                <span className="text-severe">{sevWatches} SEVERE WATCHES</span> ACTIVE
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                <button
                  type="button"
                  onClick={() =>
                    openExplain({
                      hookId: 'outlook.cat',
                      contextLabel: `SPC DAY-1 OUTLOOK · ${loc.name.toUpperCase()}`,
                      sourceLabel: 'SPC',
                      lastOk: server.outlook?.fetchedAt ?? null,
                      cadenceSec: CADENCE.spcOutlook,
                    })
                  }
                  className="inline-flex cursor-pointer items-center gap-1 text-[14px] font-medium text-amber transition-colors duration-150 hover:text-amber-hover"
                >
                  Why this risk? Explain →
                </button>
                <Link
                  to="/live"
                  className="inline-flex items-center gap-1 text-[13px] text-ink-3 transition-colors duration-150 hover:text-amber"
                >
                  Watch the atmosphere on the Live Map →
                </Link>
              </div>
            </div>
          ) : (
          <div className="relative">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div className="max-w-[560px]">
                <motion.div
                  initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                  whileInView={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ type: 'spring', duration: 0.25 }}
                >
                  <ThreatBadge category={point.local.cat} label="" />
                </motion.div>
                <p className="mt-3 font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
                  {`Organized severe storms are in today's outlook for ${loc.name}.`}
                </p>
                <p className="mt-2 text-[14px] leading-[1.5] text-ink-2">
                  Your location is inside a{' '}
                  <span className="font-medium" style={{ color: SPC_CAT_COLORS[point.local.cat] }}>
                    {point.local.label2}
                  </span>{' '}
                  area.
                  {cat && cat !== 'TSTM' && point.local.cat !== cat && (
                    <span className="text-ink-3"> Nationally, the outlook tops out at {CAT_WORD[cat]} risk.</span>
                  )}
                </p>
              </div>
              <HazardReadouts values={point.values} caption="AT YOUR POINT · — = NOT IN TODAY'S OUTLOOK AREA" />
            </div>
            <p className="mt-5 border-t border-line pt-4 font-mono text-[14px] text-ink-2">
              {point.maxHazard && (
                <>
                  <span className={point.maxHazard.color}>
                    MAX {point.maxHazard.label} {point.maxHazard.pct}%
                  </span>
                  {' · '}
                </>
              )}
              <span className="text-tornado">{torWatches} TORNADO WATCHES</span>
              {' · '}
              <span className="text-severe">{sevWatches} SEVERE WATCHES</span> ACTIVE
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                to="/live"
                className="inline-flex h-10 cursor-pointer items-center rounded-chip bg-amber px-4 text-[14px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
              >
                Open Live Map →
              </Link>
              <button
                type="button"
                onClick={() =>
                  openExplain({
                    hookId: 'outlook.cat',
                    contextLabel: `SPC DAY-1 OUTLOOK · ${loc.name.toUpperCase()}`,
                    sourceLabel: 'SPC',
                    lastOk: server.outlook?.fetchedAt ?? null,
                    cadenceSec: CADENCE.spcOutlook,
                  })
                }
                className="inline-flex h-10 cursor-pointer items-center rounded-chip border border-line px-4 text-[14px] font-medium text-ink-1 transition-colors duration-150 hover:border-line-strong hover:bg-ground-2"
              >
                Why this risk? Explain →
              </button>
            </div>
          </div>
          )
        ) : cat && cat !== 'TSTM' ? (
          /* national active-threat state (fallback location — no point set) */
          <div className="relative">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div className="max-w-[560px]">
                <motion.div
                  initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                  whileInView={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ type: 'spring', duration: 0.25 }}
                >
                  <ThreatBadge category={cat} label="" />
                </motion.div>
                <p className="mt-3 font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
                  Organized severe storms are expected today in the national outlook.
                </p>
                <p className="mt-2 text-[14px] leading-[1.5] text-ink-2">
                  National picture — set your location to see the threat at your point.
                </p>
              </div>
              <HazardReadouts values={national} caption="NATIONAL MAX" />
            </div>
            <p className="mt-5 border-t border-line pt-4 font-mono text-[14px] text-ink-2">
              <span className="text-tornado">{torWatches} TORNADO WATCHES</span>
              {' · '}
              <span className="text-severe">{sevWatches} SEVERE WATCHES</span> ACTIVE
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                to="/live"
                className="inline-flex h-10 cursor-pointer items-center rounded-chip bg-amber px-4 text-[14px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
              >
                Open Live Map →
              </Link>
              <button
                type="button"
                onClick={() =>
                  openExplain({
                    hookId: 'outlook.cat',
                    contextLabel: 'SPC DAY-1 CONVECTIVE OUTLOOK',
                    sourceLabel: 'SPC',
                    lastOk: server.outlook?.fetchedAt ?? null,
                    cadenceSec: CADENCE.spcOutlook,
                  })
                }
                className="inline-flex h-10 cursor-pointer items-center rounded-chip border border-line px-4 text-[14px] font-medium text-ink-1 transition-colors duration-150 hover:border-line-strong hover:bg-ground-2"
              >
                Why this risk? Explain →
              </button>
            </div>
          </div>
        ) : (
          /* quiet-day state (home.md §2) */
          <div className="relative flex flex-col gap-5 rounded-chip p-5 md:flex-row md:items-center" style={{ backgroundColor: 'var(--quiet-bg)' }}>
            <img src="/empty-quiet.svg" alt="" width={320} height={160} className="w-full max-w-[320px] shrink-0" />
            <div>
              <p className="font-serif text-[24px] leading-[1.15] font-semibold tracking-[-0.01em] text-ink-1 md:text-[28px]">
                A quiet day for severe weather.
              </p>
              <p className="mt-2 max-w-[520px] text-[14px] leading-[1.5] text-ink-2">
                No organized severe threat in the national outlook. Days like this are how the atmosphere recharges —
                and a good day to learn how storms work.
              </p>
              <Link
                to="/learn"
                className="mt-4 inline-flex h-10 cursor-pointer items-center rounded-chip border border-line px-4 text-[14px] font-medium text-ink-1 transition-colors duration-150 hover:border-line-strong hover:bg-ground-2"
              >
                Start with Chapter 1 →
              </Link>
            </div>
          </div>
        )}
      </DataPanel>
    </div>
  );
}

// ---------------------------------------------------------------- Section 3

function HourlyStrip({ forecast, alerts }: { forecast: NwsPointForecast | null; alerts: AlertsResponse | null }) {
  const reduced = useReducedMotion();
  const hours = useMemo(() => (forecast?.hourly?.periods ?? []).slice(0, 12), [forecast]);

  // Hours intersecting an active warning get a colored top border (home.md §3a).
  const hourThreat = useMemo(() => {
    const map = new Map<number, string>();
    const feats = alerts?.features ?? [];
    hours.forEach((p, i) => {
      const start = new Date(p.startTime).getTime();
      const end = new Date(p.endTime).getTime();
      for (const f of feats) {
        const eff = f.properties.effective ? new Date(f.properties.effective).getTime() : 0;
        const exp = f.properties.expires ? new Date(f.properties.expires).getTime() : Infinity;
        if (start < exp && end > eff) {
          const color = /tornado/i.test(f.properties.event) ? 'var(--tornado)' : 'var(--severe)';
          map.set(i, map.get(i) === 'var(--tornado)' ? 'var(--tornado)' : color);
        }
      }
    });
    return map;
  }, [hours, alerts]);

  // Temperature sparkline across the column tops. Guard the y-scale: only
  // finite values participate, and the line is hidden entirely when the
  // series has fewer than two usable points or is all zero/missing —
  // otherwise NaN/flat input draws a stray curve detached from the columns.
  const temps = hours.map((p) => (Number.isFinite(p.temperature) ? p.temperature : null));
  const validTemps = temps.filter((t): t is number => t != null);
  const showSpark = validTemps.length >= 2 && validTemps.some((t) => t !== 0);
  const min = showSpark ? Math.min(...validTemps) : 0;
  const max = showSpark ? Math.max(...validTemps) : 0;
  const span = max - min;
  const sparkY = (t: number) => 22 - (span === 0 ? 0.5 : (t - min) / span) * 18;
  const sparkPts = showSpark
    ? temps
        .map((t, i) => (t == null ? null : `${32 + i * 64},${sparkY(t).toFixed(1)}`))
        .filter((pt): pt is string => pt != null)
        .join(' ')
    : '';

  return (
    <DataPanel
      title="Next 12 hours"
      freshness={{
        source: 'NWS',
        lastOk: forecast?.hourly?.updated ?? null,
        cadenceSec: CADENCE.nwsForecast,
        affects: 'hourly timing readout',
      }}
      className="min-w-0"
      contentClassName="mt-2"
    >
      {hours.length === 0 ? (
        <p className="text-[14px] text-ink-3">Hourly forecast loading…</p>
      ) : (
        <div className="relative">
          <div className="no-scrollbar -mx-1 overflow-x-auto px-1 pb-1" style={{ scrollSnapType: 'x proximity' }}>
            <div className="relative" style={{ width: hours.length * 64 + 32 }}>
              {/* temperature sparkline across card tops (hidden when the series is unusable) */}
              {showSpark && (
                <svg
                  width={hours.length * 64 + 32}
                  height={28}
                  className="pointer-events-none absolute top-0 left-0"
                  aria-hidden
                >
                  <motion.polyline
                    points={sparkPts}
                    fill="none"
                    stroke="var(--text-2)"
                    strokeOpacity={0.55}
                    strokeWidth={1.5}
                    initial={reduced ? { opacity: 0 } : { pathLength: 0 }}
                    whileInView={reduced ? { opacity: 1 } : { pathLength: 1 }}
                    viewport={{ once: true, amount: 0.25 }}
                    transition={{ duration: 0.6, ease: EASE }}
                  />
                  {temps[0] != null && <circle cx={32} cy={sparkY(temps[0])} r={3} fill="var(--accent)" />}
                </svg>
              )}
              <div className="flex pt-8">
                {hours.map((p, i) => {
                  const pop = p.probabilityOfPrecipitation?.value ?? null;
                  return (
                    <motion.div
                      key={p.startTime}
                      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 16 }}
                      whileInView={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
                      viewport={{ once: true, amount: 0.25 }}
                      transition={{ duration: 0.3, delay: i * 0.04, ease: EASE }}
                      className="flex w-16 shrink-0 cursor-default flex-col items-center gap-1 rounded-chip border-t-2 py-2 transition-colors duration-150 hover:bg-ground-2"
                      style={{ scrollSnapAlign: 'start', borderTopColor: hourThreat.get(i) ?? 'transparent' }}
                    >
                      <span className="font-mono text-[12px] text-ink-3">{hourLabel(p.startTime)}</span>
                      <ConditionGlyph kind={conditionKind(p)} className="text-ink-2" />
                      <span className="font-mono text-[14px] text-ink-1">{Math.round(p.temperature)}°</span>
                      <span className={cn('font-mono text-[12px]', pop != null && pop >= 30 ? 'text-wind' : 'text-ink-3')}>
                        {pop != null && pop > 0 ? `${Math.round(pop)}%` : '—'}
                      </span>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </div>
          {/* right-edge scroll affordance */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-10"
            style={{ background: 'linear-gradient(to right, transparent, var(--bg-1))' }}
          />
        </div>
      )}
    </DataPanel>
  );
}

function severityColor(event: string): string {
  if (/tornado/i.test(event)) return 'var(--tornado)';
  if (/severe|thunderstorm/i.test(event)) return 'var(--severe)';
  if (/flood/i.test(event)) return 'var(--wind)';
  return 'var(--unknown)';
}

function AlertsCard({ alerts, pending, loc }: { alerts: AlertsResponse | null; pending: boolean; loc: LocState }) {
  const { openExplain } = useExplain();
  const reduced = useReducedMotion();
  // One card per actual alert — the feed repeats an alert once per zone.
  const deduped = useMemo(() => dedupeAlerts(alerts?.features ?? []), [alerts]);

  return (
    <DataPanel
      title={loc.isFallback ? 'Active alerts — national' : 'Alerts near you'}
      freshness={{
        source: 'NWS',
        lastOk: alerts?.fetchedAt ?? null,
        cadenceSec: CADENCE.nwsAlerts,
        stale: pending || (alerts?.stale ?? false),
        affects: 'local alert rows',
      }}
      className="min-w-0"
    >
      {pending ? (
        <div className="rounded-chip bg-ground-2 p-4">
          <p className="text-[14px] text-ink-2">Alert feed unavailable — retrying automatically; cached alerts would show here with their age.</p>
          <Link to="/status" className="mt-2 inline-block text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover">
            View source status →
          </Link>
        </div>
      ) : deduped.length === 0 ? (
        <div>
          <p className="text-[15px] text-ink-2">
            {loc.isFallback ? 'No active alerts nationally.' : `No active alerts near ${loc.name}.`}
          </p>
          <p className="mt-1 font-mono text-[12px] text-ink-3">Alert feed checking every 30s</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {deduped.slice(0, 6).map(({ feature: f, extraAreas }, i) => (
            <motion.li
              key={f.properties.id}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
              whileInView={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.3, delay: i * 0.07, ease: EASE }}
              className="rounded-chip border border-line bg-ground-2 p-3"
              style={{ borderLeft: `3px solid ${severityColor(f.properties.event)}` }}
            >
              <p className="text-[15px] font-semibold text-ink-1">{f.properties.event}</p>
              <p className="mt-0.5 font-mono text-[12px] text-ink-3">
                {f.properties.senderName ?? 'NWS'}
                {f.properties.expires ? ` · EXPIRES ${formatUtcTime(f.properties.expires)}` : ''}
                {extraAreas > 0 ? ` · +${extraAreas} AREA${extraAreas === 1 ? '' : 'S'}` : ''}
              </p>
              <div className="mt-1.5 flex gap-4 text-[13px]">
                <span className="text-ink-2">{f.properties.headline ?? 'Details in the full product'}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  openExplain({
                    hookId: `alert.${f.properties.event}`,
                    contextLabel: `${f.properties.event.toUpperCase()} · ${f.properties.senderName ?? 'NWS'}`,
                    issuedAt: f.properties.effective ?? null,
                    expiresAt: f.properties.expires ?? null,
                    sourceLabel: 'NWS',
                    lastOk: alerts?.fetchedAt ?? null,
                    cadenceSec: CADENCE.nwsAlerts,
                  })
                }
                className="mt-1.5 cursor-pointer text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover"
              >
                Explain →
              </button>
            </motion.li>
          ))}
        </ul>
      )}
    </DataPanel>
  );
}

// ---------------------------------------------------------------- Section 4

const TEASER_CHAPTERS = [
  { n: 1, title: 'The Spinning Heart', blurb: 'Why tornadoes happen — the rotating core of the storm.' },
  { n: 6, title: 'Shear Makes the Spin', blurb: 'Wind shear: the invisible hand that twists the updraft.' },
  { n: 13, title: 'Forecast to Warning', blurb: 'How an outlook becomes the warning on your phone.' },
];

function LearnTeaser() {
  const reduced = useReducedMotion();
  return (
    <section className="py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-serif text-[32px] leading-[1.1] font-semibold tracking-[-0.015em] text-ink-1 md:text-[40px]">
            <WordReveal text="Learn the science behind the storms" />
          </h2>
          <p className="mt-2 text-[14px] text-ink-3">
            A free 15-chapter interactive textbook — the backbone of everything Updraft shows you.
          </p>
        </div>
        <Link to="/learn" className="text-[14px] text-amber transition-colors duration-150 hover:text-amber-hover">
          Browse all chapters →
        </Link>
      </div>

      <div className="no-scrollbar -mx-1 mt-6 flex gap-6 overflow-x-auto px-1 pb-2 md:grid md:grid-cols-3 md:overflow-visible">
        {TEASER_CHAPTERS.map((ch, i) => (
          <motion.div
            key={ch.n}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
            whileInView={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, delay: i * 0.1, ease: EASE }}
            className="w-[280px] shrink-0 md:w-auto"
          >
            <Link
              to={`/learn/chapters/ch${String(ch.n).padStart(2, '0')}.html`}
              className="group block cursor-pointer overflow-hidden rounded-panel border border-line bg-ground-1 transition-all duration-150 hover:-translate-y-0.5 hover:border-line-strong"
            >
              <div className="relative aspect-[16/9] overflow-hidden">
                <img
                  src={`/img/thumb-ch${String(ch.n).padStart(2, '0')}.jpg`}
                  alt={`Chapter ${ch.n}: ${ch.title}`}
                  className="h-full w-full object-cover transition-transform duration-400 group-hover:scale-[1.03]"
                  loading="lazy"
                />
                <div
                  aria-hidden
                  className="absolute inset-0"
                  style={{ background: 'linear-gradient(to top, rgba(10,16,29,0.85), transparent 55%)' }}
                />
                <div className="absolute bottom-3 left-3">
                  <p className="label-caps text-amber">CH {ch.n}</p>
                  <p className="font-serif text-[18px] font-semibold text-ink-1">{ch.title}</p>
                </div>
              </div>
              <p className="p-3 text-[13px] leading-[1.5] text-ink-2">{ch.blurb}</p>
            </Link>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Section 5

// ---------------------------------------------------------------- Section 6

const TRUST_SOURCES = [
  { source: 'NWS ALERTS', cadenceSec: CADENCE.nwsAlerts },
  { source: 'NWS FORECAST', cadenceSec: CADENCE.nwsForecast },
  { source: 'SPC OUTLOOK', cadenceSec: CADENCE.spcOutlook },
  { source: 'IEM RADAR', cadenceSec: CADENCE.iemRadar },
];

function TrustBar({ serverPending }: { serverPending: boolean }) {
  const reports = useFetchReports();
  const now = Date.now();

  const states = TRUST_SOURCES.map((s) => {
    const report = reports.find((r) => r.source === s.source);
    return computeFreshness(
      { lastOk: report?.at ?? null, cadenceSec: s.cadenceSec, stale: report?.stale },
      now,
    );
  });
  const degraded = states.filter((s) => s === 'aging' || s === 'stale').length;
  const summary =
    degraded > 0 ? `${degraded} source${degraded === 1 ? '' : 's'} degraded` : serverPending ? 'Backend feeds pending' : 'All systems normal';

  return (
    <motion.section
      initial={{ opacity: 0 }}
      whileInView={{ opacity: 1 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.3 }}
      className="border-y border-line bg-ground-1 py-4"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="label-caps text-ink-3">Data sources</p>
        <div className="flex flex-wrap gap-2">
          {TRUST_SOURCES.map((s) => {
            const report = reports.find((r) => r.source === s.source);
            return (
              <Link key={s.source} to="/status" aria-label={`${s.source} status`}>
                <FreshnessChip
                  source={s.source}
                  lastOk={report?.at ?? null}
                  cadenceSec={s.cadenceSec}
                  stale={report?.stale}
                />
              </Link>
            );
          })}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span className={cn('font-mono text-[12px]', degraded > 0 || serverPending ? 'text-aging' : 'text-ok')}>
            {summary}
          </span>
          <Link to="/status" className="text-[13px] text-amber transition-colors duration-150 hover:text-amber-hover">
            Full status →
          </Link>
        </div>
      </div>
    </motion.section>
  );
}

// ---------------------------------------------------------------- page

export default function Home() {
  const loc = useResolvedLocation();
  const { data: forecast } = usePointForecast(loc);
  const obs = useLatestObservation(loc);
  const server = useServerFeeds(loc);

  return (
    <ServerFeedsContext.Provider value={server}>
      <Hero loc={loc} forecast={forecast} obs={obs} />
      <ThreatSection server={server} loc={loc} />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <HourlyStrip forecast={forecast} alerts={server.alerts} />
        <AlertsCard alerts={server.alerts} pending={server.alertsPending} loc={loc} />
      </div>
      <div className="mt-6 pb-12">
        <DailyStrip forecast={forecast} />
      </div>
      <LearnTeaser />
      <div className="pb-4">
        <TrustBar serverPending={server.pending || server.alertsPending} />
      </div>
    </ServerFeedsContext.Provider>
  );
}
