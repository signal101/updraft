// ModelSoundingPanel — model point-sounding view for SOUNDINGS mode (v11
// Wave 1D). A free-map click anywhere in the mode opens this panel at the
// clicked point: model chips (HRRR/RAP/GFS/NAM) pick the grid, the profile
// arrives from /api/models/sounding (ncWMS2 GetVerticalProfile proxy), and
// the SAME SkewT renderer as the observed RAOB panel draws it (variant
// "model": no parcel path/CAPE fills — parcel math is out of scope for
// gridded profiles; HRRR's 5-level grid gets the amber COARSE GRID honesty
// chip). Derived readouts: freezing level, 0–1/0–3 km SRH from the
// hodograph, 0–6 km shear — skewt.ts-validated kinematics.

import { useMemo, useState } from 'react';
import { ArrowLeft, HelpCircle, Maximize2, RefreshCw } from 'lucide-react';
import { trpc } from '@/providers/trpc';
import {
  MSND_MODELS,
  MSND_MODEL_IDS,
  estimateSurfaceHeightM,
  fmtFh,
  freezingLevelM,
  modelKinematics,
  modelSoundingToRaob,
  msndClampFh,
  msndRunHour,
} from '@/lib/msounding';
import type { MsndSelection } from '@/lib/msounding';
import { MODELS } from '@/lib/models';
import type { ModelId } from '@/lib/models';
import { analyzeSounding } from '@/lib/skewt';
import { relativeTime } from '@/lib/format';
import { useNow } from '@/hooks/useNow';
import { useExplain } from '@/components/ExplainDrawer';
import FreshnessChip from '@/components/FreshnessChip';
import SkewT from './SkewT';
import type { ChipSpec } from './SkewT';
import { FhScrub } from './SoundingModal';
import { cn } from '@/lib/utils';

const MODEL_CADENCE_SEC = 3600; // hourly-to-6-hourly runs; freshness ≈ 1 h

function fmtLatLon(lat: number, lon: number): string {
  const ns = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
  const ew = `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
  return `${ns} ${ew}`;
}

function fmtM(m: number | null): string {
  if (m == null) return '—';
  return m >= 4000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function Skeleton() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading model sounding">
      <div className="aspect-[352/382] w-full rounded-lg bg-white/[0.04]" />
      <div className="mt-3 flex gap-4">
        <div className="h-[172px] w-[152px] shrink-0 rounded-lg bg-white/[0.04]" />
        <div className="mt-5 flex-1 space-y-2">
          <div className="h-3 w-24 rounded bg-white/[0.05]" />
          <div className="h-4 w-28 rounded bg-white/[0.06]" />
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-[54px] rounded-chip bg-white/[0.05]" />
        ))}
      </div>
    </div>
  );
}

export default function ModelSoundingPanel({
  sel,
  onModelChange,
  onBack,
  onOpenFullView,
}: {
  /** Clicked point + chosen model. */
  sel: MsndSelection;
  /** Model-chip switch for the same point. */
  onModelChange: (model: ModelId) => void;
  /** Return to the observed-RAOB station view. */
  onBack?: () => void;
  /** Open the full-window sounding modal (v12 Wave 3C). */
  onOpenFullView?: () => void;
}) {
  const { openExplain } = useExplain();
  const now = useNow(60_000);

  // Forecast-hour scrub (v12 Wave 3C) — the stored hour is clamped to the
  // model's registry coverage at render time (no effect needed).
  const [fhRaw, setFh] = useState(0);
  const fh = msndClampFh(sel.model, fhRaw);

  const soundingQ = trpc.models.sounding.useQuery(
    { model: sel.model, lat: Number(sel.lat.toFixed(3)), lon: Number(sel.lon.toFixed(3)), fh },
    { retry: 1, refetchInterval: 10 * 60_000 },
  );
  const res = soundingQ.data;
  const data = res?.ok === true ? res : null;
  const failReason = res?.ok === false ? res.reason : null;

  const analysis = useMemo(() => (data ? analyzeSounding(modelSoundingToRaob(data)) : null), [data]);
  const kin = useMemo(() => (data ? modelKinematics(data) : null), [data]);
  const frzlAglM = useMemo(() => {
    if (!data) return null;
    const frzl = freezingLevelM(data.levels);
    if (frzl == null) return null;
    const sfcHgtM = estimateSurfaceHeightM(data.levels, data.surface.psfc) ?? data.levels.find((l) => l.h != null)?.h ?? 0;
    return frzl - sfcHgtM;
  }, [data]);

  const spec = MSND_MODELS[sel.model];

  const chips = useMemo<ChipSpec[]>(() => {
    if (!data || !kin) return [];
    const j = (v: number | null) => (v == null ? '—' : String(Math.round(v)));
    const sfcT = data.surface.t2m;
    const sfcTd = data.surface.td2m;
    return [
      { label: 'FRZL', value: fmtM(frzlAglM), unit: 'AGL' },
      { label: 'SRH 0–1', value: j(kin.srh01), unit: 'm²/s²', hookId: 'sounding.srh' },
      { label: 'SRH 0–3', value: j(kin.srh03), unit: 'm²/s²', hookId: 'sounding.srh' },
      { label: 'SHR 0–6', value: j(kin.shear06Kt), unit: 'kt', hookId: 'sounding.shear' },
      { label: 'MSLP', value: data.surface.mslp == null ? '—' : data.surface.mslp.toFixed(0), unit: 'hPa' },
      {
        label: '2M T/TD',
        value: sfcT == null ? '—' : `${Math.round(sfcT)}/${sfcTd == null ? '—' : Math.round(sfcTd)}`,
        unit: '°C',
      },
    ];
  }, [data, kin, frzlAglM]);

  const onExplain = (hookId: string, contextLabel: string) =>
    openExplain({
      hookId,
      contextLabel,
      sourceLabel: `${MODELS[sel.model].label} MODEL`,
      lastOk: data?.fetchedAt ?? null,
      cadenceSec: MODEL_CADENCE_SEC,
    });

  return (
    <section aria-label="Model point sounding" className="rounded-xl border border-line bg-ground-2 p-4">
      {/* header: eyebrow + back-to-observed */}
      <div className="flex items-center gap-3">
        <div className="shrink-0 font-mono text-[11px] uppercase tracking-wide text-ink-3">Model Point Sounding</div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="ms-auto inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] text-ink-3 transition-colors hover:text-amber"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Observed stations
          </button>
        )}
        {onOpenFullView && (
          <button
            type="button"
            onClick={onOpenFullView}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-chip border border-amber/40 px-2 py-1',
              'font-mono text-[11px] font-semibold tracking-wide text-amber transition-colors hover:bg-amber/10',
              onBack ? '' : 'ms-auto',
            )}
          >
            <Maximize2 className="size-3.5" aria-hidden />
            FULL VIEW
          </button>
        )}
      </div>

      {/* model chooser chips — run is always the latest */}
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Model">
        {MSND_MODEL_IDS.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onModelChange(m)}
            aria-pressed={sel.model === m}
            className={cn(
              'h-7 cursor-pointer rounded-chip border px-2.5 font-mono text-[11px] tracking-wide transition-colors',
              sel.model === m
                ? 'border-amber/60 bg-amber-dim text-amber'
                : 'border-line bg-ground-1 text-ink-3 hover:border-amber/40 hover:text-ink-1',
            )}
          >
            {MODELS[m].label}
            {MSND_MODELS[m].coarse && <span className="ml-1 text-[9px] text-ink-3">▲</span>}
          </button>
        ))}
        <FhScrub model={sel.model} fh={fh} onChange={setFh} />
        <span className="ml-auto self-center font-mono text-[10px] text-ink-3">latest run</span>
      </div>

      {/* run / point / levels header line */}
      {data && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-[12px] font-semibold tracking-wide text-ink-1">
            {MODELS[sel.model].label} · {msndRunHour(data.runAt)} · {fmtFh(fh)} · {fmtLatLon(sel.lat, sel.lon)} ·{' '}
            {data.levelsCount} LEVELS
          </span>
          {data.coarse && (
            <span className="rounded-chip border border-amber/40 bg-amber-dim px-2 py-0.5 font-mono text-[10px] tracking-wide text-amber">
              COARSE GRID
            </span>
          )}
        </div>
      )}

      {/* freshness row */}
      <div className="mt-2 mb-3 flex flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap">
        {data && (
          <>
            <span className="min-w-0 truncate font-mono text-[11px] tabular-nums text-ink-3">
              {fh === 0 ? 'f00 analysis' : `${fmtFh(fh).toLowerCase()} forecast`} · valid {relativeTime(Date.parse(data.validAt), now)} ·
              fetched {relativeTime(data.fetchedAt, now)}
              {data.gridLat != null && data.gridLon != null && (
                <> · grid pt {fmtLatLon(data.gridLat, data.gridLon)}</>
              )}
            </span>
            <FreshnessChip
              source={`TDS ${MODELS[sel.model].label}`}
              lastOk={data.fetchedAt}
              cadenceSec={MODEL_CADENCE_SEC}
              stale={data.stale}
              affects="model sounding"
              className="shrink-0"
            />
          </>
        )}
        <button
          type="button"
          onClick={() =>
            openExplain({
              hookId: 'sounding.intro',
              contextLabel: 'MODEL POINT SOUNDING',
              sourceLabel: `${MODELS[sel.model].label} MODEL`,
              lastOk: data?.fetchedAt ?? null,
              cadenceSec: MODEL_CADENCE_SEC,
            })
          }
          className="ms-auto inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] text-ink-3 transition-colors hover:text-amber"
        >
          <HelpCircle className="size-3.5" aria-hidden />
          What is a sounding?
        </button>
      </div>

      {/* body */}
      {soundingQ.isLoading ? (
        <Skeleton />
      ) : !data || !analysis ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-ground-1 px-4 py-10 text-center">
          <p className="text-[13px] text-ink-2">
            {failReason ? 'Model sounding unavailable here' : 'Model sounding temporarily unavailable'}
          </p>
          <p className="max-w-[46ch] text-[12px] leading-relaxed text-ink-3">
            {failReason ??
              `The ${MODELS[sel.model].label} grid is not responding. ${spec.note} — another model may work.`}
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
          {data.stale && (
            <div className="mb-3 rounded-chip border border-amber/25 bg-amber-dim px-2.5 py-1.5 font-mono text-[11px] text-amber">
              Showing the last available profile — the model server is delayed.
            </div>
          )}
          {data.coarse && (
            <div className="mb-3 rounded-chip border border-amber/25 bg-amber-dim px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-amber">
              HRRR serves only {data.levelsCount} isobaric levels — the profile shape is coarse. Try RAP, NAM, or
              GFS for a full-depth grid.
            </div>
          )}
          {kin?.estimatedMotion && (
            <div className="mb-3 rounded-chip border border-line bg-ground-1 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-ink-3">
              Column tops out below 6 km — SRH uses a mean-wind storm motion estimate and 0–6 km shear is
              unavailable.
            </div>
          )}
          <SkewT analysis={analysis} onExplain={onExplain} variant="model" chipsOverride={chips} />
        </>
      )}
    </section>
  );
}
