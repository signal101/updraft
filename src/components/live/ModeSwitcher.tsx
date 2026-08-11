// ModeSwitcher — the Live page's top-level mode bar (v11 Wave 1B): five
// always-visible buttons, RADAR | MODELS | SATELLITE | OBS | SOUNDINGS, each
// swapping the whole map feature (NOT a layer toggle). Rendered by Live.tsx
// as a docked strip above the map on ≥768px and as a fixed rail just above
// the mobile tab bar below that — reachable with zero drawer opens at every
// breakpoint. Visual language matches the existing chips: mono caps,
// active = amber border+text, inactive ghost.

import { LIVE_MODES } from '@/lib/map-utils';
import type { LiveMode } from '@/lib/map-utils';
import { cn } from '@/lib/utils';

const MODE_LABELS: Record<LiveMode, string> = {
  radar: 'Radar',
  models: 'Models',
  satellite: 'Satellite',
  obs: 'Obs',
  soundings: 'Soundings',
  nadocast: 'Nadocast',
};

/** Keyboard shortcut per mode (guarded in Live.tsx — never fires in
 * inputs/dialogs). Surfaced as a tooltip hint. */
const MODE_KEYS: Record<LiveMode, string> = {
  radar: 'r',
  models: 'm',
  satellite: 's',
  obs: 'o',
  soundings: 'u',
  nadocast: 'd',
};

export default function ModeSwitcher({
  mode,
  onChange,
  className,
  compact = false,
}: {
  mode: LiveMode;
  onChange: (mode: LiveMode) => void;
  className?: string;
  /** Smaller scale for the per-pane mode chip row in dual-pane compare. */
  compact?: boolean;
}) {
  return (
    <div role="tablist" aria-label="Map mode" className={cn('flex gap-1', className)}>
      {LIVE_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={mode === m}
          title={`${MODE_LABELS[m]} (${MODE_KEYS[m]})`}
          onClick={() => onChange(m)}
          className={cn(
            'flex-1 cursor-pointer rounded-chip border font-mono tracking-wide uppercase transition-colors duration-150',
            compact ? 'h-6 text-[9.5px]' : 'h-8 text-[11px]',
            mode === m
              ? 'border-amber bg-amber-dim text-amber'
              : 'border-transparent text-ink-3 hover:border-line hover:text-ink-2',
          )}
        >
          {MODE_LABELS[m]}
        </button>
      ))}
    </div>
  );
}
