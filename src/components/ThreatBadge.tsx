import { cn } from '@/lib/utils';

// ThreatBadge (design.md §7.3): categorical pill — 12% tinted bg + 1px colored
// border + colored Label text. Color is information; never plain gray.

export type SpcCategory = 'TSTM' | 'MRGL' | 'SLGT' | 'ENH' | 'MDT' | 'HIGH';

export const SPC_CATEGORY_META: Record<SpcCategory, { label: string; colorVar: string }> = {
  TSTM: { label: 'GENERAL T-STORMS', colorVar: 'var(--spc-tstm)' },
  MRGL: { label: 'MARGINAL RISK', colorVar: 'var(--spc-mrgl)' },
  SLGT: { label: 'SLIGHT RISK', colorVar: 'var(--spc-slgt)'},
  ENH: { label: 'ENHANCED RISK', colorVar: 'var(--spc-enh)' },
  MDT: { label: 'MODERATE RISK', colorVar: 'var(--spc-mdt)' },
  HIGH: { label: 'HIGH RISK', colorVar: 'var(--spc-high)' },
};

const NAMED_COLORS: Record<string, string> = {
  'Tornado Warning': 'var(--tornado)',
  'Tornado Watch': 'var(--tornado)',
  'Severe Thunderstorm Warning': 'var(--severe)',
  'Severe Thunderstorm Watch': 'var(--severe)',
  'Flash Flood Warning': 'var(--wind)',
};

export interface ThreatBadgeProps {
  /** Display text — always paired with color so color isn't the sole signal. */
  label: string;
  /** SPC category shorthand — resolves label+color automatically when given. */
  category?: SpcCategory;
  /** NWS event name ("Tornado Warning") — resolves threat-convention color. */
  event?: string;
  /** Explicit color override (CSS color or var()). */
  color?: string;
  className?: string;
}

function hexOrVarToTint(color: string, alpha: number): string {
  if (color.startsWith('var(')) return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
  return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
}

export default function ThreatBadge({ label, category, event, color, className }: ThreatBadgeProps) {
  const resolvedColor =
    color ??
    (category ? SPC_CATEGORY_META[category].colorVar : undefined) ??
    (event ? NAMED_COLORS[event] : undefined) ??
    'var(--unknown)';
  const resolvedLabel = category ? SPC_CATEGORY_META[category].label : label;

  return (
    <span
      className={cn('label-caps inline-flex items-center rounded-full border px-2.5 py-1 whitespace-nowrap', className)}
      style={{
        color: resolvedColor,
        borderColor: resolvedColor,
        backgroundColor: hexOrVarToTint(resolvedColor, 0.12),
      }}
    >
      {resolvedLabel}
    </span>
  );
}
