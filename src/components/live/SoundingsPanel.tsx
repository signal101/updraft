// SoundingsPanel — self-contained observed-soundings panel for the Live page.
// Fetches its own data (raob.raobLatest / raob.stations over tRPC), defaults
// to the station nearest the saved user location, renders the Skew-T,
// hodograph, and index chips. States: loading skeleton / error + retry /
// stale chip. Mounts with no props.

import { useEffect, useMemo, useState } from 'react';
import { HelpCircle, RefreshCw } from 'lucide-react';
import { trpc } from '@/providers/trpc';
import type { RaobSoundingResponse, RaobStationListResponse, RaobStationMeta } from '@contracts/raob';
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
interface RaobApi {
  raobLatest: {
    useQuery(
      input: { station?: string; lat?: number; lon?: number } | undefined,
      opts?: { retry?: number; refetchInterval?: number },
    ): {
      data: RaobSoundingResponse | undefined;
      isLoading: boolean;
      isError: boolean;
      refetch: () => void;
    };
  };
  stations: {
    useQuery(input?: undefined, opts?: { retry?: number }): { data: RaobStationListResponse | undefined };
  };
}
const raobApi = (trpc as unknown as { raob: RaobApi }).raob;

const RAOB_CADENCE_SEC = 12 * 3600; // 00Z/12Z balloons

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
    <div className="animate-pulse space-y-3" aria-busy="true" aria-label="Loading sounding">
      <div className="h-4 w-40 rounded bg-white/[0.06]" />
      <div className="aspect-[5/6] max-h-[420px] w-full rounded-lg bg-white/[0.04]" />
      <div className="grid grid-cols-4 gap-1.5">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-10 rounded-chip bg-white/[0.05]" />
        ))}
      </div>
    </div>
  );
}

export default function SoundingsPanel() {
  const { openExplain } = useExplain();
  const now = useNow(60_000);
  const userLoc = useUserLocation();
  const [selected, setSelected] = useState<string | null>(null);

  const stationsQ = raobApi.stations.useQuery(undefined, { retry: 1 });

  // Stations sorted by distance to the user; default = nearest.
  const sorted = useMemo<LocatedStation[]>(() => {
    const list = stationsQ.data?.stations ?? [];
    return list
      .map((s) => ({ ...s, distMi: haversineMi(userLoc.lat, userLoc.lon, s.lat, s.lon) }))
      .sort((a, b) => a.distMi - b.distMi);
  }, [stationsQ.data, userLoc]);

  const stationId = selected ?? sorted[0]?.id;
  const station = sorted.find((s) => s.id === stationId);

  const soundingQ = raobApi.raobLatest.useQuery(stationId ? { station: stationId } : undefined, {
    retry: 1,
    refetchInterval: 15 * 60_000,
  });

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
  const nearest = sorted.slice(0, 5);
  const rest = sorted.slice(5);

  return (
    <section
      aria-label="Observed soundings"
      className="rounded-xl border border-white/10 bg-white/[0.03] p-4"
    >
      {/* header row */}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="font-mono text-[11px] uppercase tracking-wide text-ink-3">Observed Sounding</div>
        {station && (
          <div className="min-w-0">
            <label className="sr-only" htmlFor="raob-station">
              Sounding station
            </label>
            <select
              id="raob-station"
              value={station.id}
              onChange={(e) => setSelected(e.target.value)}
              className="max-w-full cursor-pointer truncate rounded-chip border border-line bg-ground-2 px-2 py-1 font-mono text-[12px] text-ink-1 outline-none transition-colors hover:border-amber/40 focus:border-amber/60"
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
        <div className="ms-auto flex items-center gap-2">
          {valid && (
            <span className="font-mono text-[11px] tabular-nums text-ink-3">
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
            className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] text-ink-3 transition-colors hover:text-amber"
          >
            <HelpCircle className="size-3.5" aria-hidden />
            What is a sounding?
          </button>
        </div>
      </div>

      {/* body */}
      {soundingQ.isLoading || !stationId ? (
        <Skeleton />
      ) : soundingQ.isError || !soundingQ.data || !analysis ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-ground-2 px-4 py-10 text-center">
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
        <SkewT analysis={analysis} onExplain={onExplain} />
      )}
    </section>
  );
}
