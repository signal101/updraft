// Alert bar (live.md §8 adapted per brief): when any Tornado Warning is
// active nationally, a slim bar over the map shows count + latest issuer;
// "View" flies the map to the first polygon. Threat color as a 12% tint is
// earned attention — the only large threat-tinted surface on Live.

import { useState } from 'react';
import { X } from 'lucide-react';
import type { Feature } from 'geojson';
import { formatUtcTime } from '@/lib/format';

export interface AlertBarProps {
  warnings: Feature[];
  onView: () => void;
}

export default function AlertBar({ warnings, onView }: AlertBarProps) {
  // Dismissible (live.md §8 mobile note): hides until the warning set changes
  // (new count or different latest issuance re-earns attention).
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  const latestForKey = [...warnings].sort((a, b) => {
    const pa = (a.properties ?? {}) as { effective?: string };
    const pb = (b.properties ?? {}) as { effective?: string };
    return +new Date(pb.effective ?? 0) - +new Date(pa.effective ?? 0);
  })[0];
  const barKey = `${warnings.length}:${(latestForKey?.properties as { id?: string } | null)?.id ?? ''}`;

  if (warnings.length === 0 || dismissedFor === barKey) return null;

  const latest = [...warnings].sort((a, b) => {
    const pa = (a.properties ?? {}) as { effective?: string };
    const pb = (b.properties ?? {}) as { effective?: string };
    return +new Date(pb.effective ?? 0) - +new Date(pa.effective ?? 0);
  })[0];
  const props = (latest?.properties ?? {}) as { senderName?: string; expires?: string };
  const issuer = props.senderName?.replace(/^NWS /, '') ?? null;

  return (
    <div
      role="alert"
      className="pointer-events-auto flex items-center gap-3 rounded-panel border border-line border-l-[3px] border-l-tornado bg-[color-mix(in_srgb,var(--bg-1)_94%,transparent)] px-3 py-2 shadow-drawer backdrop-blur-[8px]"
      style={{ backgroundImage: 'linear-gradient(rgba(229,72,77,0.12), rgba(229,72,77,0.12))' }}
    >
      <span className="relative inline-flex size-2 shrink-0" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-live-pulse rounded-full bg-tornado opacity-75" />
        <span className="relative inline-flex size-2 rounded-full bg-tornado" />
      </span>
      <p className="min-w-0 flex-1 truncate text-[13px] text-ink-1">
        <span className="font-semibold">
          {warnings.length} TORNADO WARNING{warnings.length === 1 ? '' : 'S'} ACTIVE
        </span>
        {issuer && <span className="text-ink-2"> · latest {issuer}</span>}
        {props.expires && (
          <span className="hidden font-mono text-[12px] text-ink-3 sm:inline"> · exp {formatUtcTime(props.expires)}</span>
        )}
      </p>
      <button
        type="button"
        onClick={onView}
        className="h-7 shrink-0 cursor-pointer rounded-chip bg-amber px-3 text-[12.5px] font-semibold text-[#0A101D] transition-colors duration-150 hover:bg-amber-hover"
      >
        View
      </button>
      <button
        type="button"
        aria-label="Dismiss alert bar"
        onClick={() => setDismissedFor(barKey)}
        className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-chip text-ink-3 transition-colors duration-150 hover:text-ink-1"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
