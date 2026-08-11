// SoundingsPanel — self-contained observed-soundings panel for the Live page.
// Fetches its own data (raob.stations / raob.times / raob.raobLatest /
// raob.sounding over tRPC), defaults to the station nearest the saved
// location, and offers a RECENT SOUNDINGS row (descending 00Z/12Z cycles
// confirmed to have data upstream) — latest selected by default. The primary
// rendering is the server-side SHARPpy SPC window (PNG); on ANY non-200 the
// panel honestly falls back to the native SkewT with an explicit chip.
// States: loading skeleton / no-station empty / error + retry / stale note.

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { HelpCircle, MapPin, Maximize2, RefreshCw } from 'lucide-react';
import { trpc } from '@/providers/trpc';
import type {
  RaobSoundingResponse,
  RaobStationListResponse,
  RaobStationMeta,
  RaobTimesResponse,
} from '@contracts/raob';
import { analyzeSounding } from '@/lib/skewt';
import { CONUS_FALLBACK, getSavedLocation } from '@/lib/location';
import { relativeTime } from '@/lib/format';
import { useNow } from '@/hooks/useNow';
import { useExplain } from '@/components/ExplainDrawer';
import FreshnessChip from '@/components/FreshnessChip';
import SkewT from './SkewT';
import { cn } from '@/lib/utils';

// The orchestrator merges api/weather/raob-router.ts as `raob` on the app
// router. The cast keeps this file type-safe both before and after the merge
// (the runtime shape is identical).
interface RaobQueryState<T> {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}
interface RaobApi {
  raobLatest: {
    useQuery(
      input: { station?: string; lat?: number; lon?: number } | undefined,
      opts?: { retry?: number; refetchInterval?: number; enabled?: boolean },
    ): RaobQueryState<RaobSoundingResponse>;
  };
  stations: {
    useQuery(input?: undefined, opts?: { retry?: number }): { data: RaobStationListResponse | undefined };
  };
  times: {
    useQuery(input: { station: string }, opts?: { retry?: number; enabled?: boolean }): RaobQueryState<RaobTimesResponse>;
  };
  sounding: {
    useQuery(
      input: { station: string; valid: string },
      opts?: { retry?: number; enabled?: boolean },
    ): RaobQueryState<RaobSoundingResponse>;
  };
}
const raobApi = (trpc as unknown as { raob: RaobApi }).raob;

const RAOB_CADENCE_SEC = 12 * 3600; // 00Z/12Z balloons

// ------------------------------------------------------------- SHARPpy

/** Server SHARPpy render route (api/weather/sharppy.ts). `valid` omitted →
 * the latest cycle. Non-200 answers JSON {error:"sharppy-unavailable"}. */
function sharppySoundingUrl(station: string, valid: string | null): string {
  const base = `/api/sharppy/sounding.png?station=${encodeURIComponent(station)}`;
  return valid ? `${base}&valid=${encodeURIComponent(valid)}` : base;
}

/** SHARPpy SPC-window <img> with honest degradation. Cold renders take
 * ~5–8 s (labeled skeleton); on ANY load failure (non-200 JSON, network,
 * missing python stack) the native renderer (`fallback`) takes over with an
 * explicit "SHARPpy unavailable — classic renderer" chip. The PNG carries
 * SHARPpy's own banner; the caption chip is our attribution. */
export function SharppyImage({
  station,
  valid,
  fallback,
  imgClassName,
}: {
  station: string;
  /** Exact 00/12Z cycle ISO; null = latest. */
  valid: string | null;
  /** Native renderer shown on any SHARPpy failure. */
  fallback: ReactNode;
  imgClassName?: string;
}) {
  const src = sharppySoundingUrl(station, valid);
  // Callers key this component by station@valid, so a new render target
  // remounts with a fresh 'loading' state (no reset effect needed).
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');

  if (state === 'error') {
    return (
      <div>
        <div
          role="status"
          className="mb-2 inline-flex rounded-chip border border-amber/40 bg-amber-dim px-2 py-0.5 font-mono text-[10px] tracking-wide text-amber"
        >
          SHARPpy unavailable — classic renderer
        </div>
        {fallback}
      </div>
    );
  }
  return (
    <figure>
      {state === 'loading' && (
        <div
          className="flex aspect-[1180/800] w-full animate-pulse items-center justify-center rounded-lg bg-white/[0.04]"
          aria-busy="true"
          aria-label="Rendering SHARPpy sounding"
        >
          <span className="font-mono text-[11px] tracking-wide text-ink-3">RENDERING SHARPPY…</span>
        </div>
      )}
      <img
        src={src}
        alt={`SHARPpy observed sounding for ${station}${valid ? `, valid ${valid}` : ', latest cycle'}`}
        onLoad={() => setState('ok')}
        onError={() => setState('error')}
        className={cn('w-full rounded-lg', state === 'loading' && 'hidden', imgClassName)}
      />
      {state === 'ok' && (
        <figcaption className="mt-1 text-right font-mono text-[9.5px] uppercase tracking-wider text-ink-3">
          SHARPpy · SPC window
        </figcaption>
      )}
    </figure>
  );
}

// -------------------------------------------------------- recent cycles

const CYCLE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "07 Aug 12Z" chip label for a 00/12Z cycle ISO. */
function cycleChipLabel(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return `${String(d.getUTCDate()).padStart(2, '0')} ${CYCLE_MONTHS[d.getUTCMonth()]} ${String(d.getUTCHours()).padStart(2, '0')}Z`;
}

/** Descending 00Z/12Z cycle chips (raob.times — only cycles confirmed to
 * have a real profile upstream). Clicking the active chip returns to the
 * latest cycle. */
export function CycleChips({
  times,
  active,
  onPick,
}: {
  times: string[];
  active: string | null;
  onPick: (valid: string | null) => void;
}) {
  return (
    <div className="flex gap-1 overflow-x-auto pb-0.5" role="group" aria-label="Recent soundings">
      {times.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onPick(t === active ? null : t)}
          aria-pressed={t === active}
          className={cn(
            'shrink-0 cursor-pointer rounded-chip border px-2 py-0.5 font-mono text-[10.5px] tabular-nums transition-colors',
            t === active ? 'border-amber/60 bg-amber-dim text-amber' : 'border-line text-ink-3 hover:border-amber/40 hover:text-ink-2',
          )}
        >
          {cycleChipLabel(t)}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- panel

function haversineMi(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

interface LocatedStation extends RaobStationMeta {
  distMi: number;
}

/** Saved location, kept in sync with the app's location store events. */
function useUserLocation(): { lat: number; lon: number; name: string } {
  const [loc, setLoc] = useState(() => getSavedLocation() ?? CONUS_FALLBACK);
  useEffect(() => {
    const onLoc = () => setLoc(getSavedLocation() ?? CONUS_FALLBACK);
    window.addEventListener('updraft:location', onLoc);
    return () => window.removeEventListener('updraft:location', onLoc);
  }, []);
  return loc;
}

function Skeleton() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading sounding">
      <div className="aspect-[352/382] w-full rounded-lg bg-white/[0.04]" />
      <div className="mt-3 flex gap-4">
        <div className="h-[172px] w-[152px] shrink-0 rounded-lg bg-white/[0.04]" />
        <div className="mt-5 flex-1 space-y-2">
          <div className="h-3 w-24 rounded bg-white/[0.05]" />
          <div className="h-4 w-28 rounded bg-white/[0.06]" />
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="h-[54px] rounded-chip bg-white/[0.05]" />
        ))}
      </div>
    </div>
  );
}

export default function SoundingsPanel({
  station: controlledStation,
  onStationChange,
  valid: controlledValid,
  onValidChange,
  onOpenFullView,
}: {
  /** Optional controlled station id (SOUNDINGS mode map clicks). When
   * provided it wins over the internal selection; null falls back to the
   * station nearest the saved location. */
  station?: string | null;
  onStationChange?: (id: string) => void;
  /** Selected 00/12Z cycle (ISO) — null = latest. Controlled when
   * onValidChange is provided (Live.tsx URL-syncs it via ?snd=obs:…@ISO). */
  valid?: string | null;
  onValidChange?: (valid: string | null) => void;
  /** FULL VIEW → sounding modal; carries the station AND cycle the panel
   * currently shows so the modal opens on exactly that sounding. */
  onOpenFullView?: (view: { station: string | null; valid: string | null }) => void;
} = {}) {
  const { openExplain } = useExplain();
  const now = useNow(60_000);
  const userLoc = useUserLocation();
  const [selected, setSelected] = useState<string | null>(null);
  const choose = (id: string) => {
    setSelected(id);
    onStationChange?.(id);
  };

  // Cycle selection: controlled (Live.tsx deep link / URL sync) when
  // onValidChange is provided, otherwise internal.
  const [validInner, setValidInner] = useState<string | null>(null);
  const validPick = onValidChange ? (controlledValid ?? null) : validInner;
  const pickValid = useCallback(
    (v: string | null) => {
      if (onValidChange) onValidChange(v);
      else setValidInner(v);
    },
    [onValidChange],
  );

  const stationsQ = raobApi.stations.useQuery(undefined, { retry: 1 });

  // Stations sorted by distance to the user; default = nearest.
  const sorted = useMemo<LocatedStation[]>(() => {
    const list = stationsQ.data?.stations ?? [];
    return list
      .map((s) => ({ ...s, distMi: haversineMi(userLoc.lat, userLoc.lon, s.lat, s.lon) }))
      .sort((a, b) => a.distMi - b.distMi);
  }, [stationsQ.data, userLoc]);

  const stationId = controlledStation ?? selected ?? sorted[0]?.id;
  const station = sorted.find((s) => s.id === stationId);

  // A station switch returns to the latest cycle. Render-phase adjustment
  // (React's documented previous-props pattern): mount keeps the seeded/
  // deep-linked cycle, only a genuine stationId change resets it. The
  // controlled path (Live.tsx) resets valid in its own station handlers, so
  // this only touches the uncontrolled internal state.
  const [prevStation, setPrevStation] = useState(stationId);
  if (stationId !== prevStation) {
    setPrevStation(stationId);
    setValidInner(null);
  }

  // Recent 00/12Z cycles with confirmed data (descending).
  const timesQ = raobApi.times.useQuery({ station: stationId ?? '' }, { retry: 1, enabled: !!stationId });

  // Latest cycle by default; an explicit pick loads that exact cycle.
  const latestQ = raobApi.raobLatest.useQuery(stationId ? { station: stationId } : undefined, {
    retry: 1,
    refetchInterval: 15 * 60_000,
    enabled: !!stationId && validPick == null,
  });
  const cycleQ = raobApi.sounding.useQuery(
    { station: stationId ?? '', valid: validPick ?? '' },
    { retry: 1, enabled: !!stationId && validPick != null },
  );
  const soundingQ = validPick != null ? cycleQ : latestQ;

  const analysis = useMemo(
    () => (soundingQ.data ? analyzeSounding(soundingQ.data.profile) : null),
    [soundingQ.data],
  );

  const onExplain = (hookId: string, contextLabel: string) =>
    openExplain({
      hookId,
      contextLabel,
      sourceLabel: 'RAOB',
      lastOk: soundingQ.data?.fetchedAt ?? null,
      cadenceSec: RAOB_CADENCE_SEC,
    });

  const valid = soundingQ.data?.profile.valid;
  const validHour = valid ? new Date(valid).getUTCHours() : null;
  // The chip matching the DISPLAYED profile is the active one (honest even
  // when a stale last-good profile predates every listed cycle).
  const activeValid = validPick ?? valid ?? null;
  const nearest = sorted.slice(0, 5);
  const rest = sorted.slice(5);
  const noStation = stationsQ.data != null && !stationId;

  return (
    <section
      aria-label="Observed soundings"
      className="rounded-xl border border-line bg-ground-2 p-4"
    >
      {/* header: eyebrow + station picker */}
      <div className="flex items-center gap-3">
        <div className="shrink-0 font-mono text-[11px] uppercase tracking-wide text-ink-3">Observed Sounding</div>
        {station && (
          <div className="min-w-0 flex-1">
            <label className="sr-only" htmlFor="raob-station">
              Sounding station
            </label>
            <select
              id="raob-station"
              value={station.id}
              onChange={(e) => choose(e.target.value)}
              className="w-full max-w-[240px] cursor-pointer truncate rounded-chip border border-line bg-ground-1 px-2 py-1 font-mono text-[12px] text-ink-1 outline-none transition-colors hover:border-amber/40 focus:border-amber/60"
            >
              <optgroup label="Nearest to you">
                {nearest.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.name}, {s.state} · {Math.round(s.distMi)} mi
                  </option>
                ))}
              </optgroup>
              <optgroup label="All stations">
                {rest.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.name}, {s.state} · {Math.round(s.distMi)} mi
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        )}
        {onOpenFullView && (
          <button
            type="button"
            onClick={() => onOpenFullView({ station: stationId ?? null, valid: activeValid })}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-chip border border-amber/40 px-2 py-1 font-mono text-[11px] font-semibold tracking-wide text-amber transition-colors hover:bg-amber/10"
          >
            <Maximize2 className="size-3.5" aria-hidden />
            FULL VIEW
          </button>
        )}
      </div>

      {/* freshness row: one non-wrapping line, truncates gracefully */}
      <div className="mt-2 mb-3 flex flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap">
        {valid && (
          <span className="min-w-0 truncate font-mono text-[11px] tabular-nums text-ink-3">
            {String(validHour).padStart(2, '0')}Z · {relativeTime(valid, now)}
          </span>
        )}
        {soundingQ.data && (
          <FreshnessChip
            source="RAOB"
            lastOk={soundingQ.data.fetchedAt}
            cadenceSec={RAOB_CADENCE_SEC}
            stale={soundingQ.data.stale}
            affects="sounding"
            className="shrink-0"
          />
        )}
        <button
          type="button"
          onClick={() =>
            openExplain({
              hookId: 'sounding.intro',
              contextLabel: 'OBSERVED SOUNDING',
              sourceLabel: 'RAOB',
              lastOk: soundingQ.data?.fetchedAt ?? null,
              cadenceSec: RAOB_CADENCE_SEC,
            })
          }
          className="ms-auto inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] text-ink-3 transition-colors hover:text-amber"
        >
          <HelpCircle className="size-3.5" aria-hidden />
          What is a sounding?
        </button>
      </div>

      {/* recent soundings: descending 00Z/12Z cycles with confirmed data */}
      {stationId && (
        <div className="mb-3">
          {timesQ.isLoading ? (
            <div className="flex gap-1" aria-busy="true" aria-label="Loading recent soundings">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-[22px] w-[74px] shrink-0 animate-pulse rounded-chip bg-white/[0.05]" />
              ))}
            </div>
          ) : timesQ.isError ? (
            <div className="font-mono text-[10.5px] text-ink-3">
              Recent-cycle list unavailable — showing the latest cycle.
            </div>
          ) : timesQ.data && timesQ.data.times.length === 0 ? (
            <div className="font-mono text-[10.5px] text-ink-3">
              No recent soundings on file for {stationId}.
            </div>
          ) : timesQ.data ? (
            <>
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-ink-3">Recent soundings</div>
              <CycleChips times={timesQ.data.times} active={activeValid} onPick={pickValid} />
            </>
          ) : null}
        </div>
      )}

      {/* body */}
      {noStation ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-line bg-ground-1 px-4 py-10 text-center">
          <MapPin className="size-5 text-ink-3" aria-hidden />
          <p className="text-[13px] text-ink-2">No sounding stations found</p>
          <p className="max-w-[46ch] text-[12px] leading-relaxed text-ink-3">
            The RAOB station directory did not load. Check your connection and try again shortly.
          </p>
        </div>
      ) : soundingQ.isLoading || !stationId ? (
        <Skeleton />
      ) : soundingQ.isError || !soundingQ.data || !analysis ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-ground-1 px-4 py-10 text-center">
          <p className="text-[13px] text-ink-2">Sounding temporarily unavailable</p>
          <p className="max-w-[46ch] text-[12px] leading-relaxed text-ink-3">
            The balloon archive is not responding. Soundings launch at 00Z and 12Z — the previous cycle usually
            returns in a few minutes.
          </p>
          <button
            type="button"
            onClick={() => soundingQ.refetch()}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-chip border border-amber/40 px-3 py-1.5',
              'font-mono text-[12px] text-amber transition-colors hover:bg-amber/10',
            )}
          >
            <RefreshCw className="size-3.5" aria-hidden />
            Retry
          </button>
        </div>
      ) : (
        <>
          {soundingQ.data.stale && (
            <div className="mb-3 rounded-chip border border-amber/25 bg-amber-dim px-2.5 py-1.5 font-mono text-[11px] text-amber">
              Showing the previous cycle — the balloon archive is delayed.
            </div>
          )}
          <SharppyImage
            key={`${soundingQ.data.profile.station}@${soundingQ.data.profile.valid}`}
            station={soundingQ.data.profile.station}
            valid={soundingQ.data.profile.valid}
            fallback={<SkewT analysis={analysis} onExplain={onExplain} />}
          />
        </>
      )}
    </section>
  );
}
