// TransportBar — unified play/pause/scrub control for every animated source
// on the Live map (national radar loop, model frames). Weatherfront-style
// floating bottom-center bar: dark glass, amber accents.
// Driven entirely by props; the owner (Live.tsx) holds transport state and
// decides which animated source the bar is driving (model > national).
// Single-site radar is NOT animated here — IEM site recency indexes are
// byte-identical copies of the latest scan, so site mode gets a static
// LATEST SCAN chip instead of a fake scrubber.

import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface TransportFrame {
  /** Stable frame key (stamp / ISO time / index). */
  key: string;
  /** Compact mono label for the readout (e.g. "16:27Z" / "f06 · 20Z"). */
  label: string;
  /** Longer tooltip (e.g. "−35 min · valid 16:27Z"). */
  title?: string;
  /** Frame valid time — feeds the floating FrameClockChip on the map. */
  date?: Date;
}

export interface TransportBarProps {
  /** What the bar is driving — small caps, e.g. "NATIONAL LOOP", "KOHX · N0Q",
   * "HRRR · SIM REFLECTIVITY". */
  title: string;
  frames: TransportFrame[];
  index: number;
  playing: boolean;
  /** 1 | 2 | 4 → ~900/450/225 ms per frame (chosen by the owner). */
  speed: number;
  onIndex: (i: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onSpeed: (s: number) => void;
  /** Data is stale (served from last-good) — show the amber chip. */
  stale?: boolean;
  /** Model frames are still warming upstream (cold GRIB read can take
   * 15–40 s) — show a subtle amber pulse next to the title. */
  warming?: boolean;
  /** Custom warming label (default "warming model…") — the loop tile
   * prefetch shows "WARMING LOOP… n/total" while the HTTP cache warms. */
  warmingText?: string;
  className?: string;
}

const SPEEDS = [1, 2, 4] as const;

/** Loops at or under this many frames get the per-frame dot timeline;
 * longer loops keep the continuous range scrubber. */
const FRAME_DOT_MAX = 30;

/** True when the keyboard event target handles its own keys — arrows/space
 * must not hijack typing in the site search or double-fire on a focused
 * transport button (space already clicks it natively). */
function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || t.isContentEditable;
}

export default function TransportBar(props: TransportBarProps) {
  const { title, frames, index, playing, speed, onIndex, onPlay, onPause, onSpeed, stale, warming, warmingText, className } = props;
  const count = frames.length;
  const clamped = count > 0 ? Math.min(Math.max(index, 0), count - 1) : 0;
  const active = count > 0 ? frames[clamped] : null;

  // Keyboard transport: space = play/pause, ←/→ = step (wraps). Registered
  // only while the bar is mounted (i.e. an animated source is active) and
  // always cleaned up.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isEditableTarget(e.target)) return;
      if (count === 0) return;
      if (e.key === ' ') {
        e.preventDefault();
        if (playing) onPause();
        else onPlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onIndex((clamped - 1 + count) % count);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onIndex((clamped + 1) % count);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count, clamped, playing, onIndex, onPlay, onPause]);

  const step = (dir: -1 | 1) => {
    if (count === 0) return;
    onIndex((clamped + dir + count) % count);
  };

  return (
    <div
      role="group"
      aria-label={`${title} playback controls`}
      className={cn(
        'pointer-events-auto w-[min(560px,calc(100%-1rem))] rounded-panel border border-line',
        'bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-2.5 pt-1.5 pb-2 shadow-drawer backdrop-blur-[10px]',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <span className="label-caps truncate text-ink-2">{title}</span>
        <div className="flex items-center gap-1.5">
          {warming && (
            <span className="flex shrink-0 items-center gap-1.5" role="status">
              <span className="size-1.5 animate-pulse rounded-full bg-amber" aria-hidden />
              <span className="font-mono text-[10px] text-zinc-500">{warmingText ?? 'warming model…'}</span>
            </span>
          )}
          {stale && (
            <span className="rounded-chip bg-amber-dim px-1.5 py-0.5 font-mono text-[10px] text-amber">STALE</span>
          )}
          <span className="font-mono text-[11px] text-ink-3 tabular-nums">
            {count > 0 ? `${clamped + 1}/${count}` : '0/0'}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={playing ? onPause : onPlay}
          aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause (space)' : 'Play (space)'}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-chip border border-amber/40 bg-amber-dim text-amber transition-colors duration-150 hover:bg-amber hover:text-ground-0"
        >
          {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
        </button>
        <button
          type="button"
          onClick={() => step(-1)}
          aria-label="Previous frame"
          title="Previous frame (←)"
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-chip text-ink-2 transition-colors duration-150 hover:bg-ground-2 hover:text-ink-1"
        >
          <ChevronLeft className="size-4.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          aria-label="Next frame"
          title="Next frame (→)"
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-chip text-ink-2 transition-colors duration-150 hover:bg-ground-2 hover:text-ink-1"
        >
          <ChevronRight className="size-4.5" aria-hidden />
        </button>

        {count > 0 && count <= FRAME_DOT_MAX ? (
          // Per-frame dot timeline (short loops — radar/site): one clickable
          // dot per frame, current = filled amber, newest = ringed.
          <div role="group" aria-label="Frame timeline" className="mx-1 flex min-w-0 flex-1 items-center">
            {frames.map((f, i) => (
              <button
                key={f.key}
                type="button"
                onClick={() => onIndex(i)}
                aria-label={f.label}
                aria-current={i === clamped ? true : undefined}
                title={f.title ?? f.label}
                className="flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center"
              >
                <span
                  aria-hidden
                  className={cn(
                    'rounded-full transition-colors duration-150',
                    i === clamped ? 'size-2.5 bg-amber' : 'size-1.5 bg-zinc-600 hover:bg-zinc-400',
                    i === count - 1 && 'ring-1 ring-zinc-500',
                  )}
                />
              </button>
            ))}
          </div>
        ) : (
          // Long loops (satellite playlists > 30 frames) keep the scrubber —
          // dots would collapse into an unreadable strip.
          <Slider
            value={[clamped]}
            min={0}
            max={Math.max(0, count - 1)}
            step={1}
            onValueChange={([v]) => onIndex(v ?? 0)}
            aria-label="Frame scrubber"
            className="mx-1 min-w-0 flex-1 cursor-pointer"
          />
        )}

        <span
          className="hidden shrink-0 px-1 font-mono text-[11.5px] text-ink-1 tabular-nums sm:inline"
          title={active?.title ?? active?.label ?? ''}
        >
          {active?.label ?? '—'}
        </span>

        <div className="flex shrink-0 gap-0.5" role="radiogroup" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={speed === s}
              onClick={() => onSpeed(s)}
              className={cn(
                'h-8 cursor-pointer rounded-chip px-1.5 font-mono text-[11px] transition-colors duration-150',
                speed === s ? 'bg-amber-dim text-amber' : 'text-ink-3 hover:text-ink-2',
              )}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>

      {/* Compact frame label row for narrow screens (slider stays primary). */}
      <div className="px-1 pt-1 text-center font-mono text-[11px] text-ink-1 tabular-nums sm:hidden">
        {active?.label ?? '—'}
      </div>
    </div>
  );
}

// -------------------------------------------------------- site transport
// Single-site radar fills the SAME bottom-center transport slot (Wave 2C —
// an empty slot read as broken). Wave 3B: this bar is the WARMING/fallback
// state only — once 2+ archive volumes decode, the real transport takes over
// (IEM fallback copy lives on the chip). There is no honest single-site loop (IEM
// recency indexes are byte-identical copies of the latest scan), so the play
// control is visibly disabled and explains why, and a quick-action chip
// jumps to the real national mosaic loop.

export type SiteTransportState = 'loading' | 'ok' | 'empty' | 'error';

export interface SiteTransportBarProps {
  /** e.g. "KOHX · N0Q · LATEST SCAN 14:32 UTC". */
  title: string;
  /** Tile-health verdict for the active site+product (useSiteTileVerdict). */
  state: SiteTransportState;
  /** Dismiss the empty/error status chip (re-checks on the 2-min refresh). */
  onDismissStatus: () => void;
  /** Quick action: switch to the national n0q loop (already centered on the
   * site after the selection fly-to). */
  onViewNational: () => void;
  className?: string;
}

const SITE_STATUS: Record<SiteTransportState, { text: string; tone: 'dim' | 'amber' } | null> = {
  loading: { text: 'LOADING SITE TILES…', tone: 'dim' },
  ok: null,
  empty: { text: 'NO ECHOES IN RANGE — clear air or site down', tone: 'amber' },
  error: { text: 'SITE DATA UNAVAILABLE', tone: 'amber' },
};

export function SiteTransportBar({ title, state, onDismissStatus, onViewNational, className }: SiteTransportBarProps) {
  const status = SITE_STATUS[state];
  return (
    <div
      role="group"
      aria-label={`${title} — single-site latest scan`}
      className={cn(
        'pointer-events-auto w-[min(560px,calc(100%-1rem))] rounded-panel border border-line',
        'bg-[color-mix(in_srgb,var(--bg-1)_92%,transparent)] px-2.5 pt-1.5 pb-2 shadow-drawer backdrop-blur-[10px]',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <span className="label-caps truncate text-ink-2">{title}</span>
        {status && (
          <span
            role="status"
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-chip px-1.5 py-0.5 font-mono text-[10px]',
              status.tone === 'amber' ? 'bg-amber-dim text-amber' : 'text-ink-3',
            )}
          >
            {status.text}
            {status.tone === 'amber' && (
              <button
                type="button"
                onClick={onDismissStatus}
                aria-label="Dismiss site status"
                className="inline-flex size-3.5 cursor-pointer items-center justify-center rounded-full hover:text-ink-1"
              >
                <X className="size-2.5" aria-hidden />
              </button>
            )}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Site loop still warming"
              aria-disabled="true"
              title="Site loop still warming — why?"
              className="inline-flex size-8 shrink-0 cursor-not-allowed items-center justify-center rounded-chip border border-line text-ink-3/60"
            >
              <Play className="size-4" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" className="w-72 border-line bg-ground-1 text-[12px] leading-snug text-ink-2">
            The Level-2 engine is still pulling this site’s archive volumes — the real loop transport
            (up to 12 frames) appears as soon as 2+ scans are decoded. The national mosaic loops
            1–6 h in the meantime.
          </PopoverContent>
        </Popover>
        <span className="min-w-0 flex-1 px-1 font-mono text-[11px] text-ink-3">
          Latest scan live via IEM — the site loop unlocks as scans cache
        </span>
        <button
          type="button"
          onClick={onViewNational}
          title="Switch to the animated national mosaic loop (1–6 h)"
          className="h-8 shrink-0 cursor-pointer rounded-chip border border-amber/40 bg-amber-dim px-2.5 font-mono text-[10.5px] tracking-wide text-amber uppercase transition-colors duration-150 hover:bg-amber hover:text-ground-0"
        >
          View national loop
        </button>
      </div>
    </div>
  );
}
