// SkewT — pure SVG observed-sounding renderer (no chart libs), redesigned for
// the ~400px Live drawer: full-bleed axis labels inside the canvas (≥11px),
// subtle grid hierarchy, staggered LCL/LFC/EL labels in a right-hand gutter
// (leader ticks from the marker pressure, ≥26px apart so they can never
// collide), wind barbs at the far right, a larger hodograph with 20/40/60 kt
// rings + height-band legend, and a uniform 3-column index-chip grid.
//
// Geometry note: lib `toXY` maps P_BOT → rect.y (pinned by skewt.test.ts), so
// the plot rect is passed with a NEGATIVE height — rect.y is the bottom edge
// and pressure decreases upward, the standard skew-T orientation. All lib path
// helpers are linear in rect.height, so they work unchanged.

import { useMemo } from 'react';
import type {
  CleanLevel,
  PlotRect,
  SoundingAnalysis,
} from '@/lib/skewt';
import {
  HODO_RINGS_KT,
  P_BOT,
  P_TOP,
  areaBetweenPath,
  dryAdiabatPath,
  hodoTrace,
  hodoTransform,
  interpLogP,
  isobarPath,
  isothermPath,
  mixingRatioPath,
  parcelPath,
  toXY,
  tracePath,
  windBarb,
} from '@/lib/skewt';
import { cn } from '@/lib/utils';

export interface SkewTProps {
  analysis: SoundingAnalysis;
  /** ExplainDrawer bridge: chip click → hookId (e.g. 'sounding.cape'). */
  onExplain: (hookId: string, contextLabel: string) => void;
  /** 'model' (v11 Wave 1D): gridded point sounding — parcel path, CAPE/CIN
   * fills and LCL/LFC/EL markers are hidden (parcel math is out of scope on
   * model grids; HRRR serves only 5 isobaric levels). Traces, wind barbs,
   * hodograph and RM marker render identically. */
  variant?: 'observed' | 'model';
  /** Model-mode chip set (freezing level / SRH / shear / surface readouts);
   * overrides the observed parcel-index chips. */
  chipsOverride?: ChipSpec[];
  className?: string;
}

const AMBER = '#F2A93B';
const DEW = '#7FC98F';
const CIN_FILL = '#94A3B8';
const GRID_MAJOR = 'rgba(255,255,255,0.10)';
const GRID = 'rgba(255,255,255,0.065)';
const GRID_FAINT = 'rgba(255,255,255,0.04)';
const FRAME = 'rgba(255,255,255,0.14)';
const INK2 = 'rgba(235,238,245,0.62)';
const INK3 = 'rgba(235,238,245,0.45)';

// ---------------------------------------------------------- skew-t geometry
const VB_W = 352;
const VB_H = 382;
const TOP_M = 16;
const LEFT_M = 36;
const PLOT_W = 228;
const PLOT_H = 342;
const PLOT_TOP = TOP_M;
const PLOT_BOT = TOP_M + PLOT_H;
const PLOT_R = LEFT_M + PLOT_W;
/** rect.y is the BOTTOM edge; negative height flips pressure upright. */
const PLOT: PlotRect = { x: LEFT_M, y: PLOT_BOT, width: PLOT_W, height: -PLOT_H };
const LABEL_X = PLOT_R + 9;
const BARB_X = VB_W - 22;
const CLIP_ID = 'skewt-plot-clip';

const ISOBARS = [1000, 850, 700, 500, 400, 300, 250, 200, 150, 100];
const ISOTHERMS = [-40, -30, -20, -10, 0, 10, 20, 30, 40];
const DRY_ADIABAT_T0 = [-30, -20, -10, 0, 10, 20, 30, 40]; // °C at 1000 hPa
const MIXR = [2, 4, 8, 12, 16, 20]; // g/kg
const MARKER_GAP = 26; // px — min vertical separation of staggered labels

function fmtM(m: number | null): string {
  if (m == null) return '—';
  return m >= 4000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

export interface ChipSpec {
  label: string;
  value: string;
  unit: string;
  /** Explain hook; absent → the chip renders as a static readout. */
  hookId?: string;
}

function chips(a: SoundingAnalysis): ChipSpec[] {
  const j = (v: number) => String(Math.round(v));
  return [
    { label: 'SBCAPE', value: j(a.sb.cape), unit: 'J/kg', hookId: 'sounding.cape' },
    { label: 'MLCAPE', value: j(a.ml.cape), unit: 'J/kg', hookId: 'sounding.cape' },
    { label: 'MUCAPE', value: j(a.mu.cape), unit: 'J/kg', hookId: 'sounding.cape' },
    { label: 'SBCIN', value: j(a.sb.cin), unit: 'J/kg', hookId: 'sounding.cin' },
    { label: 'LCL', value: fmtM(a.sb.lclHghtM), unit: 'AGL', hookId: 'sounding.lcl' },
    { label: 'LFC', value: fmtM(a.sb.lfcHghtM), unit: 'AGL', hookId: 'sounding.lfc' },
    { label: 'EL', value: fmtM(a.sb.elHghtM), unit: 'AGL', hookId: 'sounding.el' },
    { label: 'SRH 0–1', value: a.srh01 == null ? '—' : j(a.srh01), unit: 'm²/s²', hookId: 'sounding.srh' },
    { label: 'SRH 0–3', value: a.srh03 == null ? '—' : j(a.srh03), unit: 'm²/s²', hookId: 'sounding.srh' },
    { label: 'SHR 0–6', value: a.shear06Kt == null ? '—' : String(Math.round(a.shear06Kt)), unit: 'kt', hookId: 'sounding.shear' },
    { label: 'PWAT', value: a.pwatMm == null ? '—' : a.pwatMm.toFixed(0), unit: 'mm', hookId: 'sounding.pwat' },
  ];
}

/** Wind barb rows down the right edge, spaced ≥30 px apart, inside the plot. */
function barbLevels(levels: CleanLevel[]): CleanLevel[] {
  const withWind = levels.filter((l) => l.uKt != null && l.vKt != null && l.pres <= P_BOT && l.pres >= P_TOP);
  const out: CleanLevel[] = [];
  let lastY = -Infinity;
  for (const l of withWind) {
    const y = toXY(0, l.pres, PLOT).y;
    if (Math.abs(y - lastY) < 30) continue;
    lastY = y;
    out.push(l);
  }
  return out;
}

interface LevelMarker {
  key: string;
  pres: number;
  /** marker pressure → y on the plot */
  y: number;
  /** staggered label center y (≥ MARKER_GAP from the previous label) */
  labelY: number;
  /** x of the dot on the temperature trace */
  dotX: number | null;
}

/** LCL/LFC/EL markers with right-gutter label positions, staggered ≥26 px. */
function levelMarkers(a: SoundingAnalysis): LevelMarker[] {
  const defs: Array<{ key: string; pres: number | null }> = [
    { key: 'LCL', pres: a.sb.lclPres },
    { key: 'LFC', pres: a.sb.lfcPres },
    { key: 'EL', pres: a.sb.elPres },
  ];
  const items = defs
    .filter((d): d is { key: string; pres: number } => d.pres != null && d.pres <= P_BOT && d.pres >= P_TOP)
    .map((d) => {
      const envT = interpLogP(a.levels, d.pres, (l) => l.tC);
      return {
        key: d.key,
        pres: d.pres,
        y: toXY(0, d.pres, PLOT).y,
        labelY: 0,
        dotX: envT == null ? null : Math.min(Math.max(toXY(envT, d.pres, PLOT).x, PLOT.x + 3), PLOT_R - 3),
      };
    })
    .sort((m, n) => m.y - n.y);
  let prev = PLOT_TOP + 10 - MARKER_GAP;
  for (const m of items) {
    m.labelY = Math.min(Math.max(m.y, prev + MARKER_GAP), PLOT_BOT - 10);
    prev = m.labelY;
  }
  return items;
}

/** Exported (v12 Wave 3C) so the full-window SoundingModal composes the same
 * renderer at a larger size. */
export function SkewTSvg({
  a,
  variant = 'observed',
  svgClassName,
}: {
  a: SoundingAnalysis;
  variant?: 'observed' | 'model';
  /** Optional override for the <svg> class (e.g. height-capped in the modal). */
  svgClassName?: string;
}) {
  const isModel = variant === 'model';
  const tPath = useMemo(() => tracePath(a.levels, 'tC', PLOT), [a]);
  const tdPath = useMemo(() => tracePath(a.levels, 'tdC', PLOT), [a]);
  const pPath = useMemo(() => (isModel ? '' : parcelPath(a.sb.path, PLOT)), [a, isModel]);
  const capeArea = useMemo(
    () =>
      !isModel && a.sb.lfcPres != null && a.sb.elPres != null
        ? areaBetweenPath(a.sb.path, a.levels, a.sb.lfcPres, a.sb.elPres, PLOT)
        : '',
    [a, isModel],
  );
  const cinArea = useMemo(
    () =>
      !isModel && a.sb.lfcPres != null && a.sb.cin < -5
        ? areaBetweenPath(a.sb.path, a.levels, a.sfcPres, a.sb.lfcPres, PLOT)
        : '',
    [a, isModel],
  );
  const barbs = useMemo(() => barbLevels(a.levels), [a]);
  const markers = useMemo(() => (isModel ? [] : levelMarkers(a)), [a, isModel]);

  return (
    <svg
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      className={svgClassName ?? 'block h-auto w-full'}
      role="img"
      aria-label="Skew-T log-P diagram"
    >
      <defs>
        <clipPath id={CLIP_ID}>
          <rect x={PLOT.x} y={PLOT_TOP} width={PLOT_W} height={PLOT_H} />
        </clipPath>
      </defs>

      {/* plot background + frame */}
      <rect x={PLOT.x} y={PLOT_TOP} width={PLOT_W} height={PLOT_H} fill="rgba(255,255,255,0.015)" />

      <g clipPath={`url(#${CLIP_ID})`}>
        {/* isotherms (subtle diagonal grid) */}
        {ISOTHERMS.map((t) => (
          <path key={`it${t}`} d={isothermPath(t, PLOT)} stroke={GRID_FAINT} strokeWidth={1} fill="none" />
        ))}
        {/* dry adiabats + mixing-ratio lines (faintest tier) */}
        {DRY_ADIABAT_T0.map((t) => (
          <path key={`da${t}`} d={dryAdiabatPath(t, 1000, PLOT)} stroke={GRID_FAINT} strokeWidth={1} strokeDasharray="3 4" fill="none" />
        ))}
        {MIXR.map((w) => (
          <path key={`mr${w}`} d={mixingRatioPath(w, PLOT)} stroke="rgba(127,201,143,0.08)" strokeWidth={1} strokeDasharray="2 4" fill="none" />
        ))}
        {/* isobars (strongest grid tier; 1000/500 emphasized) */}
        {ISOBARS.map((p) => (
          <path
            key={`ib${p}`}
            d={isobarPath(p, PLOT)}
            stroke={p === 1000 || p === 500 ? GRID_MAJOR : GRID}
            strokeWidth={1}
            fill="none"
          />
        ))}

        {/* CAPE / CIN soft fills */}
        {capeArea && <path d={capeArea} fill={AMBER} fillOpacity={0.1} stroke="none" />}
        {cinArea && <path d={cinArea} fill={CIN_FILL} fillOpacity={0.1} stroke="none" />}

        {/* marker pressure guidelines (faint, across the plot) */}
        {markers.map((m) => (
          <line
            key={`gl-${m.key}`}
            x1={PLOT.x}
            y1={m.y}
            x2={PLOT_R}
            y2={m.y}
            stroke={AMBER}
            strokeWidth={1}
            strokeDasharray="2 4"
            opacity={0.22}
          />
        ))}

        {/* traces: parcel (dashed), dewpoint (green), temperature (amber) */}
        {pPath && <path d={pPath} stroke={AMBER} strokeWidth={1.75} strokeDasharray="6 4" fill="none" opacity={0.85} />}
        <path d={tdPath} stroke={DEW} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
        <path d={tPath} stroke={AMBER} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />

        {/* marker dots on the temperature trace */}
        {markers.map((m) =>
          m.dotX == null ? null : (
            <circle key={`dot-${m.key}`} cx={m.dotX} cy={m.y} r={3} fill={AMBER} stroke="rgba(10,16,29,0.9)" strokeWidth={1} />
          ),
        )}
      </g>

      <rect x={PLOT.x} y={PLOT_TOP} width={PLOT_W} height={PLOT_H} fill="none" stroke={FRAME} strokeWidth={1} />

      {/* pressure axis (left), fully inside the canvas */}
      <text x={2} y={11} fontSize={9} fill={INK3} className="font-mono">
        hPa
      </text>
      {ISOBARS.map((p) => (
        <text
          key={`ipl${p}`}
          x={LEFT_M - 7}
          y={toXY(0, p, PLOT).y + 4}
          textAnchor="end"
          fontSize={12}
          fill={INK3}
          className="font-mono"
        >
          {p}
        </text>
      ))}

      {/* temperature axis (bottom), every 20 °C */}
      {ISOTHERMS.filter((t) => t % 20 === 0).map((t) => (
        <text
          key={`itl${t}`}
          x={toXY(t, P_BOT, PLOT).x}
          y={VB_H - 8}
          textAnchor="middle"
          fontSize={12}
          fill={INK3}
          className="font-mono"
        >
          {t}
        </text>
      ))}
      <text x={VB_W - 2} y={VB_H - 8} textAnchor="end" fontSize={9} fill={INK3} className="font-mono">
        °C
      </text>

      {/* staggered LCL/LFC/EL labels, right gutter + leader ticks */}
      {markers.map((m) => (
        <g key={`mk-${m.key}`}>
          <line x1={PLOT_R + 1} y1={m.y} x2={LABEL_X - 3} y2={m.labelY} stroke={INK3} strokeWidth={0.75} />
          <text x={LABEL_X} y={m.labelY - 1} fontSize={11} fontWeight={600} fill={AMBER} className="font-mono">
            {m.key}
          </text>
          <text x={LABEL_X} y={m.labelY + 9} fontSize={8.5} fill={INK3} className="font-mono">
            {Math.round(m.pres)} mb
          </text>
        </g>
      ))}

      {/* wind barbs, far-right column */}
      {barbs.map((l) => {
        const y = toXY(0, l.pres, PLOT).y;
        const drct = (Math.atan2(-(l.uKt as number), -(l.vKt as number)) * 180) / Math.PI;
        const sknt = Math.hypot(l.uKt as number, l.vKt as number);
        const b = windBarb(BARB_X, y, (drct + 360) % 360, sknt, 16);
        if (b.calm) return <circle key={l.pres} cx={BARB_X} cy={y} r={2.5} fill="none" stroke={INK3} strokeWidth={1} />;
        return (
          <g key={l.pres} stroke={INK2} strokeWidth={1.1} strokeLinecap="round">
            <line x1={b.staff.x1} y1={b.staff.y1} x2={b.staff.x2} y2={b.staff.y2} />
            {b.feathers.map((f, i) => (
              <line key={i} x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2} />
            ))}
            {b.pennants.map((p, i) => (
              <polygon key={i} points={p.map((pt) => `${pt.x},${pt.y}`).join(' ')} fill={INK2} stroke="none" />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

// -------------------------------------------------------------- hodograph
const HODO_W = 152;
const HODO_PLOT = 152;
const HODO_H = 172;
const HODO_RECT: PlotRect = { x: 0, y: 0, width: HODO_PLOT, height: HODO_PLOT };

function hodoSegColor(agl: number): string {
  if (agl <= 1000) return '#EF4444'; // 0–1 km red
  if (agl <= 3000) return AMBER; // 1–3 km amber
  if (agl <= 6000) return '#FDE047'; // 3–6 km yellow
  return 'rgba(255,255,255,0.3)';
}

function HodographSvg({ a }: { a: SoundingAnalysis }) {
  // Scale to the fastest wind (≥70 kt) so jet-strength profiles stay on-plot.
  const maxKt = useMemo(() => {
    let m = 0;
    for (const l of a.levels) {
      if (l.uKt == null || l.vKt == null) continue;
      m = Math.max(m, Math.hypot(l.uKt, l.vKt));
    }
    return Math.max(70, Math.ceil(m / 10) * 10);
  }, [a]);
  const t = useMemo(() => hodoTransform(HODO_RECT, maxKt), [maxKt]);
  const trace = useMemo(() => hodoTrace(a.levels, a.sfcHghtM, t), [a, t]);
  const kmDots = useMemo(
    () =>
      [1000, 3000, 6000]
        .map((target) => trace.find((pt) => Math.abs(pt.agl - target) < 400))
        .filter((pt): pt is { p: { x: number; y: number }; agl: number } => pt != null),
    [trace],
  );

  return (
    <svg viewBox={`0 0 ${HODO_W} ${HODO_H}`} className="block h-auto w-full" role="img" aria-label="Hodograph">
      {/* rings + labels */}
      {HODO_RINGS_KT.map((r) => {
        const rr = r * t.pxPerKt;
        return (
          <g key={r}>
            <circle cx={t.cx} cy={t.cy} r={rr} fill="none" stroke={GRID} strokeWidth={1} />
            <text
              x={t.cx + 3}
              y={t.cy - rr + 10}
              fontSize={9}
              fill={INK3}
              className="font-mono"
              stroke="rgba(10,16,29,0.85)"
              strokeWidth={2.5}
              paintOrder="stroke"
            >
              {r}
            </text>
          </g>
        );
      })}
      {/* cross axes out to the 60 kt ring */}
      <line x1={t.cx - 60 * t.pxPerKt} y1={t.cy} x2={t.cx + 60 * t.pxPerKt} y2={t.cy} stroke={GRID_FAINT} />
      <line x1={t.cx} y1={t.cy - 60 * t.pxPerKt} x2={t.cx} y2={t.cy + 60 * t.pxPerKt} stroke={GRID_FAINT} />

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
            strokeWidth={2.25}
            strokeLinecap="round"
          />
        );
      })}

      {/* 1 / 3 / 6 km height dots */}
      {kmDots.map((pt) => (
        <circle key={pt.agl} cx={pt.p.x} cy={pt.p.y} r={2} fill={hodoSegColor(pt.agl)} stroke="rgba(255,255,255,0.7)" strokeWidth={0.75} />
      ))}

      {/* Bunkers RM storm motion */}
      {a.bunkersRM &&
        (() => {
          const rad = (a.bunkersRM.dir * Math.PI) / 180;
          const p = t.toXY(-a.bunkersRM.spdKt * Math.sin(rad), -a.bunkersRM.spdKt * Math.cos(rad));
          return (
            <g>
              <circle cx={p.x} cy={p.y} r={4} fill="none" stroke="#fff" strokeWidth={1.4} />
              <line x1={p.x - 6.5} y1={p.y} x2={p.x + 6.5} y2={p.y} stroke="#fff" strokeWidth={1.1} />
              <line x1={p.x} y1={p.y - 6.5} x2={p.x} y2={p.y + 6.5} stroke="#fff" strokeWidth={1.1} />
              <text
                x={p.x + 8}
                y={p.y - 6}
                fontSize={9}
                fill="rgba(255,255,255,0.8)"
                className="font-mono"
                stroke="rgba(10,16,29,0.9)"
                strokeWidth={2.5}
                paintOrder="stroke"
              >
                RM
              </text>
            </g>
          );
        })()}

      {/* legend: height-band swatches */}
      <g fontSize={9.5} fill={INK3} className="font-mono">
        <line x1={14} y1={163} x2={24} y2={163} stroke="#EF4444" strokeWidth={3} strokeLinecap="round" />
        <text x={28} y={166}>0–1</text>
        <line x1={54} y1={163} x2={64} y2={163} stroke={AMBER} strokeWidth={3} strokeLinecap="round" />
        <text x={68} y={166}>1–3</text>
        <line x1={94} y1={163} x2={104} y2={163} stroke="#FDE047" strokeWidth={3} strokeLinecap="round" />
        <text x={108} y={166}>3–6 km</text>
      </g>
    </svg>
  );
}

export default function SkewT({ analysis, onExplain, variant = 'observed', chipsOverride, className }: SkewTProps) {
  const a = analysis;
  const chipSet = chipsOverride ?? chips(a);
  return (
    <div className={cn('min-w-0', className)}>
      <SkewTSvg a={a} variant={variant} />

      {/* hodograph + storm motion */}
      <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="w-[152px] shrink-0">
          <div className="mb-1 flex items-baseline justify-between font-mono text-[10px] uppercase tracking-wider text-ink-3">
            <span>Hodograph</span>
            <span className="normal-case tracking-normal">kt</span>
          </div>
          <HodographSvg a={a} />
        </div>
        <div className="min-w-0 flex-1 basis-[140px] pt-5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-ink-3">Storm motion</div>
          <div className="mt-1 whitespace-nowrap font-mono text-[15px] font-semibold tabular-nums leading-none text-ink-1">
            {a.bunkersRM ? `${Math.round(a.bunkersRM.dir)}° / ${Math.round(a.bunkersRM.spdKt)}` : '—'}
            {a.bunkersRM && <span className="ml-1 text-[10px] font-normal text-ink-3">kt</span>}
          </div>
          <div className="mt-1 font-mono text-[10px] text-ink-3">Bunkers right mover</div>
          <p className="mt-2.5 text-[11px] leading-relaxed text-ink-3">
            Wind trace colored by height above ground; rings every 20 kt.
          </p>
        </div>
      </div>

      {/* indices readout: uniform 3-column mono chips, click → ExplainDrawer
          (chips without a hookId render as static readouts). */}
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {chipSet.map((c) =>
          c.hookId ? (
            <button
              key={c.label}
              type="button"
              onClick={() => onExplain(c.hookId as string, `SOUNDING · ${c.label}`)}
              className="flex min-h-[54px] cursor-pointer flex-col justify-center gap-1 rounded-chip border border-line bg-ground-1 px-2 py-1.5 text-left transition-colors duration-150 hover:border-amber/40 hover:bg-ground-3"
            >
              <span className="font-mono text-[9.5px] uppercase tracking-wider text-ink-3">{c.label}</span>
              <span className="whitespace-nowrap font-mono text-[14px] font-semibold tabular-nums leading-none text-ink-1">
                {c.value}
                <span className="ml-1 text-[10px] font-normal text-ink-3">{c.unit}</span>
              </span>
            </button>
          ) : (
            <div
              key={c.label}
              className="flex min-h-[54px] flex-col justify-center gap-1 rounded-chip border border-line bg-ground-1 px-2 py-1.5 text-left"
            >
              <span className="font-mono text-[9.5px] uppercase tracking-wider text-ink-3">{c.label}</span>
              <span className="whitespace-nowrap font-mono text-[14px] font-semibold tabular-nums leading-none text-ink-1">
                {c.value}
                <span className="ml-1 text-[10px] font-normal text-ink-3">{c.unit}</span>
              </span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
