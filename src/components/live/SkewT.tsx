// SkewT — pure SVG observed-sounding renderer (no chart libs).
// Dark panel on the app ground (#0A101D family): subtle white/6 grid,
// temperature trace amber #F2A93B, dewpoint green #7FC98F, SB parcel path
// dashed amber with soft CAPE fill (amber 0.12) and CIN fill (slate 0.12).
// Wind barbs along the right edge; hodograph with 0–1/1–3/3–6 km segments
// and the Bunkers RM marker; mono index chips wired to the ExplainDrawer.

import { useMemo } from 'react';
import type {
  CleanLevel,
  PlotRect,
  SoundingAnalysis,
} from '@/lib/skewt';
import {
  HODO_RINGS_KT,
  P_BOT,
  areaBetweenPath,
  dryAdiabatPath,
  hodoTrace,
  hodoTransform,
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
  className?: string;
}

const AMBER = '#F2A93B';
const DEW = '#7FC98F';
const GRID = 'rgba(255,255,255,0.06)';
const GRID_FAINT = 'rgba(255,255,255,0.035)';
const INK3 = 'rgba(235,238,245,0.42)';

const SKEW_W = 460;
const SKEW_H = 560;
const PLOT: PlotRect = { x: 34, y: 12, width: 352, height: 536 };
const BARB_X = PLOT.x + PLOT.width + 30;

const ISOBARS = [1000, 850, 700, 500, 400, 300, 250, 200, 150, 100];
const ISOTHERMS = [-40, -30, -20, -10, 0, 10, 20, 30, 40];
const DRY_ADIABAT_T0 = [-30, -20, -10, 0, 10, 20, 30, 40]; // °C at 1000 hPa
const MIXR = [2, 4, 8, 12, 16, 20]; // g/kg

function fmtM(m: number | null): string {
  if (m == null) return '—';
  return m >= 4000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

interface ChipSpec {
  label: string;
  value: string;
  unit: string;
  hookId: string;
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

/** Wind barb rows down the right edge, spaced ≥26 px apart. */
function barbLevels(levels: CleanLevel[]): CleanLevel[] {
  const withWind = levels.filter((l) => l.uKt != null && l.vKt != null && l.pres <= 1050);
  const out: CleanLevel[] = [];
  let lastY = -Infinity;
  for (const l of withWind) {
    const y = toXY(0, l.pres, PLOT).y;
    if (Math.abs(y - lastY) < 26) continue;
    lastY = y;
    out.push(l);
  }
  return out;
}

function levelMark(y: number, label: string | null, color: string) {
  return (
    <g key={`${label}-${y}`}>
      <line x1={PLOT.x - 6} y1={y} x2={PLOT.x + PLOT.width} y2={y} stroke={color} strokeWidth={1} strokeDasharray="3 3" opacity={0.55} />
      {label && (
        <text x={PLOT.x - 9} y={y + 3.5} textAnchor="end" fontSize={9.5} fill={color} fontFamily="inherit">
          {label}
        </text>
      )}
    </g>
  );
}

function SkewTSvg({ a }: { a: SoundingAnalysis }) {
  const tPath = useMemo(() => tracePath(a.levels, 'tC', PLOT), [a]);
  const tdPath = useMemo(() => tracePath(a.levels, 'tdC', PLOT), [a]);
  const pPath = useMemo(() => parcelPath(a.sb.path, PLOT), [a]);
  const capeArea = useMemo(
    () =>
      a.sb.lfcPres != null && a.sb.elPres != null
        ? areaBetweenPath(a.sb.path, a.levels, a.sb.lfcPres, a.sb.elPres, PLOT)
        : '',
    [a],
  );
  const cinArea = useMemo(
    () =>
      a.sb.lfcPres != null && a.sb.cin < -5
        ? areaBetweenPath(a.sb.path, a.levels, a.sfcPres, a.sb.lfcPres, PLOT)
        : '',
    [a],
  );
  const barbs = useMemo(() => barbLevels(a.levels), [a]);

  return (
    <svg viewBox={`0 0 ${SKEW_W} ${SKEW_H}`} className="h-auto w-full max-w-[460px]" role="img" aria-label="Skew-T log-P diagram">
      {/* grid */}
      {ISOBARS.map((p) => (
        <g key={`ib${p}`}>
          <path d={isobarPath(p, PLOT)} stroke={GRID} strokeWidth={1} fill="none" />
          <text x={PLOT.x + 3} y={toXY(0, p, PLOT).y + 10} fontSize={9} fill={INK3} fontFamily="inherit">
            {p}
          </text>
        </g>
      ))}
      {ISOTHERMS.map((t) => (
        <path key={`it${t}`} d={isothermPath(t, PLOT)} stroke={GRID} strokeWidth={1} fill="none" />
      ))}
      {ISOTHERMS.filter((t) => t % 20 === 0).map((t) => (
        <text key={`itl${t}`} x={toXY(t, P_BOT, PLOT).x} y={SKEW_H - 2} textAnchor="middle" fontSize={9} fill={INK3} fontFamily="inherit">
          {t}
        </text>
      ))}
      {DRY_ADIABAT_T0.map((t) => (
        <path key={`da${t}`} d={dryAdiabatPath(t, 1000, PLOT)} stroke={GRID_FAINT} strokeWidth={1} fill="none" />
      ))}
      {MIXR.map((w) => (
        <path key={`mr${w}`} d={mixingRatioPath(w, PLOT)} stroke="rgba(127,201,143,0.07)" strokeWidth={1} fill="none" />
      ))}

      {/* frame */}
      <rect x={PLOT.x} y={PLOT.y} width={PLOT.width} height={PLOT.height} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth={1} />

      {/* level markers */}
      {a.sb.lclPres != null && levelMark(toXY(0, a.sb.lclPres, PLOT).y, 'LCL', AMBER)}
      {a.sb.lfcPres != null && levelMark(toXY(0, a.sb.lfcPres, PLOT).y, 'LFC', AMBER)}
      {a.sb.elPres != null && levelMark(toXY(0, a.sb.elPres, PLOT).y, 'EL', AMBER)}

      {/* CAPE / CIN soft fills */}
      {capeArea && <path d={capeArea} fill={AMBER} fillOpacity={0.12} stroke="none" />}
      {cinArea && <path d={cinArea} fill="#94A3B8" fillOpacity={0.12} stroke="none" />}

      {/* traces */}
      {pPath && <path d={pPath} stroke={AMBER} strokeWidth={1.5} strokeDasharray="5 4" fill="none" opacity={0.9} />}
      <path d={tdPath} stroke={DEW} strokeWidth={2} fill="none" strokeLinejoin="round" />
      <path d={tPath} stroke={AMBER} strokeWidth={2} fill="none" strokeLinejoin="round" />

      {/* wind barbs, right edge */}
      {barbs.map((l) => {
        const y = toXY(0, l.pres, PLOT).y;
        const drct = (Math.atan2(-(l.uKt as number), -(l.vKt as number)) * 180) / Math.PI;
        const sknt = Math.hypot(l.uKt as number, l.vKt as number);
        const b = windBarb(BARB_X, y, (drct + 360) % 360, sknt, 22);
        if (b.calm) return <circle key={l.pres} cx={BARB_X} cy={y} r={3} fill="none" stroke={INK3} strokeWidth={1} />;
        return (
          <g key={l.pres} stroke={INK3} strokeWidth={1.2} strokeLinecap="round">
            <line x1={b.staff.x1} y1={b.staff.y1} x2={b.staff.x2} y2={b.staff.y2} />
            {b.feathers.map((f, i) => (
              <line key={i} x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2} />
            ))}
            {b.pennants.map((p, i) => (
              <polygon key={i} points={p.map((pt) => `${pt.x},${pt.y}`).join(' ')} fill={INK3} stroke="none" />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function hodoSegColor(agl: number): string {
  if (agl <= 1000) return '#EF4444'; // 0–1 km red
  if (agl <= 3000) return AMBER; // 1–3 km amber
  if (agl <= 6000) return '#FDE047'; // 3–6 km yellow
  return 'rgba(255,255,255,0.25)';
}

function HodographSvg({ a }: { a: SoundingAnalysis }) {
  const RECT: PlotRect = { x: 0, y: 0, width: 200, height: 200 };
  const t = useMemo(() => hodoTransform(RECT, 70), []);
  const trace = useMemo(() => hodoTrace(a.levels, a.sfcHghtM, t), [a, t]);

  return (
    <svg viewBox="0 0 200 216" className="h-auto w-full max-w-[200px]" role="img" aria-label="Hodograph">
      {HODO_RINGS_KT.map((r) => (
        <g key={r}>
          <circle cx={t.cx} cy={t.cy} r={r * t.pxPerKt} fill="none" stroke={GRID} strokeWidth={1} />
          <text x={t.cx + r * t.pxPerKt * 0.72} y={t.cy - r * t.pxPerKt * 0.72 - 2} fontSize={8.5} fill={INK3} fontFamily="inherit">
            {r}
          </text>
        </g>
      ))}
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
            strokeWidth={2}
            strokeLinecap="round"
          />
        );
      })}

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
              <text x={p.x + 8} y={p.y - 6} fontSize={8.5} fill="rgba(255,255,255,0.75)" fontFamily="inherit">
                RM
              </text>
            </g>
          );
        })()}

      {/* legend */}
      <g fontSize={8.5} fontFamily="inherit" fill={INK3}>
        <rect x={4} y={198} width={8} height={3} fill="#EF4444" />
        <text x={16} y={202}>0–1</text>
        <rect x={42} y={198} width={8} height={3} fill={AMBER} />
        <text x={54} y={202}>1–3</text>
        <rect x={80} y={198} width={8} height={3} fill="#FDE047" />
        <text x={92} y={202}>3–6 km</text>
      </g>
    </svg>
  );
}

export default function SkewT({ analysis, onExplain, className }: SkewTProps) {
  const a = analysis;
  return (
    <div className={cn('min-w-0', className)}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-[300px]">
          <SkewTSvg a={a} />
        </div>
        <div className="w-[168px] shrink-0">
          <div className="mb-1 font-mono text-[11px] uppercase tracking-wide text-ink-3">Hodograph</div>
          <HodographSvg a={a} />
        </div>
      </div>

      {/* indices readout: mono chips, click → ExplainDrawer */}
      <div className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
        {chips(a).map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => onExplain(c.hookId, `SOUNDING · ${c.label}`)}
            className="rounded-chip border border-line bg-ground-2 px-2 py-1.5 text-left transition-colors duration-150 hover:border-amber/40 hover:bg-ground-3"
          >
            <div className="font-mono text-[10px] uppercase tracking-wide text-ink-3">{c.label}</div>
            <div className="font-mono text-[13px] tabular-nums text-ink-1">
              {c.value}
              <span className="ml-1 text-[10px] text-ink-3">{c.unit}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
