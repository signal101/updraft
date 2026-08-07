// SoundingModal — full-window point sounding (v12 Wave 3C), the
// WeatherFront-style deep dive: near-full-viewport Radix Dialog with a big
// skew-T (parcel path + CAPE/CIN fills + LCL/LFC/EL markers — always the
// "observed" variant, even for model grids, with the coarse-grid honesty
// chip for HRRR), a hodograph with RM/LM/MW/SM storm-motion markers and
// height-colored 0–12 km dots, an hour scrub for model forecast soundings,
// and the full parameter grid (CAPE / thermo / shear-SRH / composites /
// storm motion / hazards) from parcel.ts + composites.ts. Works for BOTH
// model point soundings and observed RAOB soundings — the same parcel math
// runs on either profile.

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { trpc } from '@/providers/trpc';
import type { RaobSoundingResponse } from '@contracts/raob';
import {
  MSND_MODELS,
  fmtFh,
  modelSoundingToRaob,
  msndClampFh,
  msndRunHour,
} from '@/lib/msounding';
import type { MsndSelection } from '@/lib/msounding';
import { MODELS, formatRunToken } from '@/lib/models';
import type { ModelId } from '@/lib/models';
import { analyzeSounding } from '@/lib/skewt';
import {
  HODO_RINGS_KT,
  hodoTrace,
  hodoTransform,
  interpWind,
  srh as srhImpl,
  windColumn,
} from '@/lib/skewt';
import type { PlotRect } from '@/lib/skewt';
import { fullThermoFromRaob } from '@/lib/parcel';
import { shearBetweenKt } from '@/lib/parcel';
import type { ThermoAnalysis } from '@/lib/parcel';
import { composites } from '@/lib/composites';
import type { CompositeAnalysis, MotionVec } from '@/lib/composites';
import { cn } from '@/lib/utils';
import { SkewTSvg } from './SkewT';

// --------------------------------------------------------------------- types

/** What the modal shows: a model grid point (with forecast-hour scrub) or an
 * observed RAOB station (null = the panel default / nearest). */
export type SndViewTarget =
  | { kind: 'model'; sel: MsndSelection }
  | { kind: 'raob'; station: string | null };

// tRPC raob router cast (same pattern as SoundingsPanel).
interface RaobApi {
  raobLatest: {
    useQuery(
      input: { station?: string; lat?: number; lon?: number } | undefined,
      opts?: { retry?: number; enabled?: boolean },
    ): { data: RaobSoundingResponse | undefined; isLoading: boolean; refetch: () => void };
  };
}
const raobApi = (trpc as unknown as { raob: RaobApi }).raob;

// ------------------------------------------------------------------- helpers

function fmtLatLon(lat: number, lon: number): string {
  return `${lat.toFixed(2)}${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}${lon >= 0 ? 'E' : 'W'}`;
}

function fmtM(m: number | null | undefined): string {
  if (m == null) return '—';
  return m >= 4000 ? `${(m / 1000).toFixed(1)}k` : `${Math.round(m)}`;
}

function fmtJ(v: number | null | undefined): string {
  return v == null ? '—' : String(Math.round(v));
}

function fmtKt(v: number | null | undefined): string {
  return v == null ? '—' : String(Math.round(v));
}

function fmt1(v: number | null | undefined, digits = 1): string {
  return v == null ? '—' : v.toFixed(digits);
}

function fmtMotion(m: MotionVec | null): string {
  return m ? `${Math.round(m.dir)}°/${Math.round(m.spdKt)}` : '—';
}

function validLabel(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
}

// ---------------------------------------------------------------- hour scrub

/** Forecast-hour scrub (‹ F## › + select) from the registry coverage lists. */
export function FhScrub({ model, fh, onChange }: { model: ModelId; fh: number; onChange: (fh: number) => void }) {
  const hours = MSND_MODELS[model].forecastHours;
  if (hours.length === 0) return null;
  const idx = Math.max(0, hours.indexOf(fh));
  const btn =
    'inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip border border-line bg-ground-1 text-ink-2 transition-colors hover:border-amber/40 hover:text-amber disabled:cursor-default disabled:opacity-30 disabled:hover:border-line disabled:hover:text-ink-2';
  return (
    <div className="inline-flex items-center gap-1" role="group" aria-label="Forecast hour">
      <button type="button" className={btn} disabled={idx <= 0} onClick={() => onChange(hours[idx - 1])} aria-label="Previous forecast hour">
        <ChevronLeft className="size-3.5" aria-hidden />
      </button>
      <select
        value={fh}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Forecast hour"
        className="h-6 cursor-pointer rounded-chip border border-line bg-ground-1 px-1 font-mono text-[11px] tabular-nums text-ink-1 outline-none hover:border-amber/40 focus:border-amber/60"
      >
        {hours.map((h) => (
          <option key={h} value={h}>
            {fmtFh(h)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={btn}
        disabled={idx >= hours.length - 1}
        onClick={() => onChange(hours[idx + 1])}
        aria-label="Next forecast hour"
      >
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

// ----------------------------------------------------------------- hodograph

const HODO_VB = 340;
const HODO_RECT: PlotRect = { x: 0, y: 0, width: HODO_VB, height: HODO_VB };
const GRID = 'rgba(255,255,255,0.065)';
const INK3 = 'rgba(235,238,245,0.45)';

function hodoSegColor(agl: number): string {
  if (agl <= 1000) return '#EF4444';
  if (agl <= 3000) return '#F2A93B';
  if (agl <= 6000) return '#FDE047';
  if (agl <= 9000) return '#4ADE80';
  return '#60A5FA';
}

const MARKER_STYLE: Record<string, { color: string; label: string }> = {
  rm: { color: '#FFFFFF', label: 'RM' },
  lm: { color: '#67E8F9', label: 'LM' },
  mw: { color: '#FDE047', label: 'MW' },
  sm: { color: '#F0ABFC', label: 'SM' },
};

function ModalHodograph({ t, c }: { t: ThermoAnalysis; c: CompositeAnalysis }) {
  const col = useMemo(() => windColumn(t.levels, t.sfcHghtM), [t]);
  const maxKt = useMemo(() => {
    let m = 0;
    for (const l of t.levels) {
      if (l.uKt == null || l.vKt == null) continue;
      m = Math.max(m, Math.hypot(l.uKt, l.vKt));
    }
    for (const mv of [c.motions.rm, c.motions.lm, c.motions.mw, c.motions.sm]) {
      if (mv) m = Math.max(m, mv.spdKt);
    }
    return Math.max(70, Math.ceil((m + 5) / 10) * 10);
  }, [t, c]);
  const tf = useMemo(() => hodoTransform(HODO_RECT, maxKt), [maxKt]);
  const trace = useMemo(() => hodoTrace(t.levels, t.sfcHghtM, tf), [t, tf]);
  // Height-colored dots every km 0–12 (interpolated on the wind column).
  const kmDots = useMemo(() => {
    const out: Array<{ x: number; y: number; km: number }> = [];
    for (let km = 0; km <= 12; km++) {
      const w = km === 0 ? (col.length > 0 ? { u: col[0].uKt, v: col[0].vKt } : null) : interpWind(col, km * 1000);
      if (!w) continue;
      const p = tf.toXY(w.u, w.v);
      out.push({ x: p.x, y: p.y, km });
    }
    return out;
  }, [col, tf]);
  const markers = useMemo(
    () =>
      (Object.keys(MARKER_STYLE) as Array<keyof typeof MARKER_STYLE>)
        .map((k) => {
          const mv = c.motions[k as 'rm' | 'lm' | 'mw' | 'sm'];
          if (!mv) return null;
          return { k, p: tf.toXY(mv.uKt, mv.vKt), ...MARKER_STYLE[k] };
        })
        .filter((m): m is NonNullable<typeof m> => m != null),
    [c, tf],
  );

  return (
    <svg viewBox={`0 0 ${HODO_VB} ${HODO_VB}`} className="mx-auto block h-[44vh] w-auto max-w-full" role="img" aria-label="Hodograph with storm-motion markers">
      {HODO_RINGS_KT.map((r) =>
        r <= maxKt ? (
          <g key={r}>
            <circle cx={tf.cx} cy={tf.cy} r={r * tf.pxPerKt} fill="none" stroke={GRID} strokeWidth={1} />
            <text x={tf.cx + 4} y={tf.cy - r * tf.pxPerKt + 12} fontSize={10} fill={INK3} className="font-mono">
              {r}
            </text>
          </g>
        ) : null,
      )}
      <line x1={tf.cx - 60 * tf.pxPerKt} y1={tf.cy} x2={tf.cx + 60 * tf.pxPerKt} y2={tf.cy} stroke={GRID} />
      <line x1={tf.cx} y1={tf.cy - 60 * tf.pxPerKt} x2={tf.cx} y2={tf.cy + 60 * tf.pxPerKt} stroke={GRID} />

      {/* trace, colored by AGL band */}
      {trace.slice(1).map((pt, i) => {
        const prev = trace[i];
        return (
          <line
            key={i}
            x1={prev.p.x}
            y1={prev.p.y}
            x2={pt.p.x}
            y2={pt.p.y}
            stroke={hodoSegColor((prev.agl + pt.agl) / 2)}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        );
      })}

      {/* 0–12 km height dots + labels */}
      {kmDots.map((d) => (
        <g key={d.km}>
          <circle cx={d.x} cy={d.y} r={3} fill={hodoSegColor(d.km * 1000)} stroke="rgba(255,255,255,0.75)" strokeWidth={0.9} />
          {d.km % 3 === 0 && (
            <text x={d.x + 6} y={d.y - 5} fontSize={9.5} fill={INK3} className="font-mono" stroke="rgba(10,16,29,0.9)" strokeWidth={2.5} paintOrder="stroke">
              {d.km}
            </text>
          )}
        </g>
      ))}

      {/* storm-motion markers */}
      {markers.map((m) => (
        <g key={m.k}>
          {m.k === 'mw' ? (
            <rect x={m.p.x - 4} y={m.p.y - 4} width={8} height={8} fill="none" stroke={m.color} strokeWidth={1.5} />
          ) : m.k === 'sm' ? (
            <polygon
              points={`${m.p.x},${m.p.y - 5} ${m.p.x + 5},${m.p.y} ${m.p.x},${m.p.y + 5} ${m.p.x - 5},${m.p.y}`}
              fill="none"
              stroke={m.color}
              strokeWidth={1.5}
            />
          ) : (
            <circle cx={m.p.x} cy={m.p.y} r={4.5} fill="none" stroke={m.color} strokeWidth={1.5} />
          )}
          <text x={m.p.x + 7} y={m.p.y - 6} fontSize={10} fontWeight={600} fill={m.color} className="font-mono" stroke="rgba(10,16,29,0.9)" strokeWidth={2.5} paintOrder="stroke">
            {m.label}
          </text>
        </g>
      ))}

      {/* legend */}
      <g fontSize={9.5} fill={INK3} className="font-mono">
        {([
          ['0–1', '#EF4444'],
          ['1–3', '#F2A93B'],
          ['3–6', '#FDE047'],
          ['6–9', '#4ADE80'],
          ['9+', '#60A5FA'],
        ] as const).map(([lab, colr], i) => (
          <g key={lab}>
            <line x1={12 + i * 62} y1={HODO_VB - 12} x2={22 + i * 62} y2={HODO_VB - 12} stroke={colr} strokeWidth={3} strokeLinecap="round" />
            <text x={26 + i * 62} y={HODO_VB - 9}>
              {lab} km
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}

// ------------------------------------------------------------ parameter grid

interface GridGroup {
  title: string;
  rows: Array<[string, string]>;
}

function ParamGrid({ t, c }: { t: ThermoAnalysis; c: CompositeAnalysis }) {
  const groups = useMemo<GridGroup[]>(() => {
    const bwd = (lo: number, hi: number) => fmtKt(shearBetweenKt(t.levels, t.sfcHghtM, lo, hi));
    return [
      {
        title: 'CAPE (J/kg)',
        rows: [
          ['SB', `${fmtJ(t.sb?.cape)} / ${fmtJ(t.sb?.cin)}`],
          ['ML', `${fmtJ(t.ml?.cape)} / ${fmtJ(t.ml?.cin)}`],
          ['MU', `${fmtJ(t.mu?.cape)} / ${fmtJ(t.mu?.cin)}`],
          ['0–3 km ML', fmtJ(t.cape03)],
          ['0–6 km ML', fmtJ(t.cape06)],
          ['DCAPE', fmtJ(t.dcape)],
        ],
      },
      {
        title: 'Thermo',
        rows: [
          ['LCL/LFC/EL (m)', `${fmtM(t.ml?.lclHghtM)}/${fmtM(t.ml?.lfcHghtM)}/${fmtM(t.ml?.elHghtM)}`],
          ['LR 0–3 / 0–6', `${fmt1(t.lr03)} / ${fmt1(t.lr06)} °C/km`],
          ['LR 2–6', `${fmt1(t.lr26)} °C/km`],
          ['LR 850–500', `${fmt1(t.lr85)} °C/km`],
          ['LR 700–500', `${fmt1(t.lr75)} °C/km`],
          ['PWAT', t.pwatIn == null ? '—' : `${t.pwatIn.toFixed(2)} in`],
          ['MeanW 100mb', t.meanMixrGkg == null ? '—' : `${t.meanMixrGkg.toFixed(1)} g/kg`],
          ['MidRH / LowRH', `${fmt1(t.midRhPct, 0)} / ${fmt1(t.lowRhPct, 0)} %`],
          ['ConvT', t.convTempC == null ? '—' : `${t.convTempC.toFixed(0)} °C`],
          ['WBZ / FRZL', `${fmtM(t.wbzAglM)} / ${fmtM(t.frzlAglM)} m`],
        ],
      },
      {
        title: 'Shear / SRH',
        rows: [
          ['BWD 0–.5/0–1 km', `${bwd(0, 500)} / ${bwd(0, 1000)} kt`],
          ['BWD 0–3/0–6 km', `${bwd(0, 3000)} / ${bwd(0, 6000)} kt`],
          ['BWD 1–3/3–6 km', `${bwd(1000, 3000)} / ${bwd(3000, 6000)} kt`],
          ['SRH 0–1/0–3', `${fmtJ(c.motions.sm ? srhOf(t, c, 1000) : null)} / ${fmtJ(c.motions.sm ? srhOf(t, c, 3000) : null)} m²/s²`],
          ['ESRH (EIL)', c.eil?.esrh == null ? '—' : `${fmtJ(c.eil.esrh)} m²/s²`],
          ['EBWD', c.eil?.ebwdKt == null ? '—' : `${fmtKt(c.eil.ebwdKt)} kt`],
          ['Streamwise ω', c.streamwisePct == null ? '—' : `${c.streamwisePct.toFixed(0)} %`],
          ['EIL base/top', c.eil ? `${fmtM(c.eil.baseAglM)}/${fmtM(c.eil.topAglM)} m` : 'none'],
        ],
      },
      {
        title: 'Composites',
        rows: [
          ['EHI 0–1 / 0–3', `${fmt1(c.ehi01)} / ${fmt1(c.ehi03)}`],
          ['SCP', fmt1(c.scp)],
          ['STP (fixed+CIN)', fmt1(c.stp)],
          ['SHIP', fmt1(c.ship)],
          ['BRN', fmt1(c.brn, 0)],
          ['SigSVR', fmt1(c.sigSvr)],
          ['SHERBE', fmt1(c.sherbe)],
          ['VGP', fmt1(c.vgp, 2)],
        ],
      },
      {
        title: 'Storm motion (°/kt)',
        rows: [
          ['RM (Bunkers)', fmtMotion(c.motions.rm)],
          ['LM (mirrored)', fmtMotion(c.motions.lm)],
          ['MW (0–6 mean)', fmtMotion(c.motions.mw)],
          [`SM${c.motions.smEstimated ? ' (est.)' : ''}`, fmtMotion(c.motions.sm)],
        ],
      },
    ];
  }, [t, c]);

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {groups.map((g) => (
        <div key={g.title} className="rounded-lg border border-line bg-ground-1 p-2.5">
          <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-3">{g.title}</div>
          <dl className="space-y-1">
            {g.rows.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-2">
                <dt className="shrink-0 font-mono text-[10.5px] text-ink-3">{k}</dt>
                <dd className="whitespace-nowrap font-mono text-[11.5px] tabular-nums text-ink-1">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}

      {/* Hazards: EF2+ ingredients (Thompson/SPC normalization — explicitly
          NOT a calibrated probability). */}
      <div className="rounded-lg border border-line bg-ground-1 p-2.5">
        <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-3">Hazards · EF2+ ingredients</div>
        {c.ef2Ingredients ? (
          <div className="space-y-1.5">
            {(
              [
                ['CAPE', c.ef2Ingredients.cape],
                ['LCL', c.ef2Ingredients.lcl],
                ['ESRH', c.ef2Ingredients.esrh],
                ['EBWD', c.ef2Ingredients.ebwd],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex items-center gap-2">
                <span className="w-10 shrink-0 font-mono text-[10.5px] text-ink-3">{k}</span>
                <div className="h-1.5 min-w-0 flex-1 rounded-full bg-white/[0.06]">
                  <div className="h-1.5 rounded-full bg-amber/80" style={{ width: `${Math.round(v * 100)}%` }} />
                </div>
                <span className="w-8 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-ink-2">{v.toFixed(2)}</span>
              </div>
            ))}
            <p className="pt-0.5 font-mono text-[9px] leading-snug text-ink-3">
              Thompson/SPC normalized ingredients — not a calibrated probability.
            </p>
          </div>
        ) : (
          <div className="font-mono text-[11px] text-ink-3">—</div>
        )}
      </div>
    </div>
  );
}

/** SRH helper for the grid (uses the modal's storm motion). */
function srhOf(t: ThermoAnalysis, c: CompositeAnalysis, topAgl: number): number | null {
  const sm = c.motions.sm;
  if (!sm) return null;
  return srhImpl(windColumn(t.levels, t.sfcHghtM), sm, topAgl);
}

// -------------------------------------------------------------------- body

interface BodyData {
  headerTitle: string;
  headerSub: string;
  analysis: NonNullable<ReturnType<typeof analyzeSounding>>;
  thermo: ThermoAnalysis;
  comp: CompositeAnalysis;
  coarse: boolean;
  stale: boolean;
}

function ModalBody({ d }: { d: BodyData }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {d.stale && (
        <div className="rounded-chip border border-amber/25 bg-amber-dim px-2.5 py-1.5 font-mono text-[11px] text-amber">
          Showing the last available profile — the upstream server is delayed.
        </div>
      )}
      {d.coarse && (
        <div className="rounded-chip border border-amber/25 bg-amber-dim px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-amber">
          HRRR serves only 5 isobaric levels — parcel values are coarse-grid estimates. RAP, NAM, or GFS give a
          full-depth profile.
        </div>
      )}
      <div className="grid flex-none grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-ink-3">
            Skew-T · SB parcel (dashed) · CAPE/CIN shaded
          </div>
          <SkewTSvg a={d.analysis} variant="observed" svgClassName="mx-auto block h-[44vh] w-auto max-w-full" />
        </div>
        <div className="min-w-0">
          <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-ink-3">
            Hodograph · RM/LM/MW/SM · 0–12 km
          </div>
          <ModalHodograph t={d.thermo} c={d.comp} />
        </div>
      </div>
      <ParamGrid t={d.thermo} c={d.comp} />
    </div>
  );
}

function ModalError({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
      <p className="text-[13px] text-ink-2">Sounding unavailable</p>
      <p className="max-w-[60ch] text-[12px] leading-relaxed text-ink-3">{reason}</p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-chip border border-amber/40 px-3 py-1.5 font-mono text-[12px] text-amber transition-colors hover:bg-amber/10"
      >
        <RefreshCw className="size-3.5" aria-hidden />
        Retry
      </button>
    </div>
  );
}

function ModelView({ sel, onTitle }: { sel: MsndSelection; onTitle: (t: { title: string; sub: string }) => void }) {
  // Stored hour, clamped to the model's registry coverage at render time.
  const [fhRaw, setFh] = useState(0);
  const fh = msndClampFh(sel.model, fhRaw);
  const q = trpc.models.sounding.useQuery(
    { model: sel.model, lat: Number(sel.lat.toFixed(3)), lon: Number(sel.lon.toFixed(3)), fh },
    { retry: 1 },
  );
  const res = q.data;
  const data = res?.ok === true ? res : null;

  const body = useMemo<BodyData | null>(() => {
    if (!data) return null;
    const raob = modelSoundingToRaob(data);
    const analysis = analyzeSounding(raob);
    const thermo = fullThermoFromRaob(raob);
    if (!analysis || !thermo) return null;
    return {
      headerTitle: '',
      headerSub: '',
      analysis,
      thermo,
      comp: composites(thermo),
      coarse: data.coarse,
      stale: data.stale,
    };
  }, [data]);

  useEffect(() => {
    onTitle({
      title: `Point Sounding — ${MODELS[sel.model].label} ${data ? formatRunToken(data.run) : ''} ${fmtFh(fh)}`,
      sub: data
        ? `INIT ${validLabel(data.runAt)} · VALID ${validLabel(data.validAt ?? data.runAt)} · ${fmtLatLon(sel.lat, sel.lon)}${
            data.gridLat != null && data.gridLon != null ? ` (grid ${fmtLatLon(data.gridLat, data.gridLon)})` : ''
          }`
        : `${fmtLatLon(sel.lat, sel.lon)}`,
    });
  }, [data, fh, sel, onTitle]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        {(['hrrr', 'rap', 'gfs', 'nam'] as const).map((m) => (
          <span
            key={m}
            className={cn(
              'rounded-chip border px-2 py-0.5 font-mono text-[11px]',
              sel.model === m ? 'border-amber/60 bg-amber-dim text-amber' : 'border-line text-ink-3',
            )}
          >
            {MODELS[m].label}
          </span>
        ))}
        <FhScrub model={sel.model} fh={fh} onChange={setFh} />
        <span className="ml-auto font-mono text-[10px] text-ink-3">
          {data ? `${data.levelsCount} levels · run ${msndRunHour(data.runAt)}` : ''}
        </span>
      </div>
      {q.isLoading ? (
        <div className="flex flex-1 items-center justify-center p-10">
          <div className="h-40 w-full max-w-md animate-pulse rounded-lg bg-white/[0.04]" aria-busy="true" aria-label="Loading sounding" />
        </div>
      ) : !body ? (
        <ModalError reason={res?.ok === false ? res.reason : 'The profile could not be analyzed.'} onRetry={() => q.refetch()} />
      ) : (
        <ModalBody d={body} />
      )}
    </>
  );
}

function RaobView({ station, onTitle }: { station: string | null; onTitle: (t: { title: string; sub: string }) => void }) {
  const q = raobApi.raobLatest.useQuery(station ? { station } : undefined, { retry: 1 });
  const body = useMemo<BodyData | null>(() => {
    if (!q.data) return null;
    const analysis = analyzeSounding(q.data.profile);
    const thermo = fullThermoFromRaob(q.data.profile);
    if (!analysis || !thermo) return null;
    return {
      headerTitle: '',
      headerSub: '',
      analysis,
      thermo,
      comp: composites(thermo),
      coarse: false,
      stale: q.data.stale,
    };
  }, [q.data]);

  useEffect(() => {
    const meta = q.data?.stationMeta;
    onTitle({
      title: `Point Sounding — RAOB ${meta?.id ?? station ?? ''}`,
      sub: q.data
        ? `VALID ${validLabel(q.data.profile.valid)} · ${meta ? `${meta.name}, ${meta.state} · ${fmtLatLon(meta.lat, meta.lon)}` : ''}`
        : 'loading…',
    });
  }, [q.data, station, onTitle]);

  if (q.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-10">
        <div className="h-40 w-full max-w-md animate-pulse rounded-lg bg-white/[0.04]" aria-busy="true" aria-label="Loading sounding" />
      </div>
    );
  }
  if (!body) return <ModalError reason="The balloon archive is not responding — soundings launch at 00Z and 12Z." onRetry={() => q.refetch()} />;
  return <ModalBody d={body} />;
}

// -------------------------------------------------------------------- modal

export default function SoundingModal({ target, onClose }: { target: SndViewTarget | null; onClose: () => void }) {
  const [title, setTitle] = useState<{ title: string; sub: string }>({ title: 'Point Sounding', sub: '' });
  const onTitle = useMemo(() => (t: { title: string; sub: string }) => setTitle(t), []);

  return (
    <DialogPrimitive.Root open={target != null} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-xl border border-line bg-ground-0 shadow-2xl outline-none md:inset-8 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
          aria-describedby={undefined}
        >
          {/* header */}
          <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate font-mono text-[13px] font-semibold tracking-wide text-ink-1">
                {title.title}
              </DialogPrimitive.Title>
              <div className="truncate font-mono text-[11px] text-ink-3">{title.sub}</div>
            </div>
            <DialogPrimitive.Close
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-chip border border-line text-ink-3 transition-colors hover:border-amber/40 hover:text-amber"
              aria-label="Close"
            >
              <X className="size-4" aria-hidden />
            </DialogPrimitive.Close>
          </div>

          {target?.kind === 'model' && <ModelView key={`${target.sel.model}@${target.sel.lat},${target.sel.lon}`} sel={target.sel} onTitle={onTitle} />}
          {target?.kind === 'raob' && <RaobView key={target.station ?? 'default'} station={target.station} onTitle={onTitle} />}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
