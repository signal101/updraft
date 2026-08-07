import type { ConditionKind } from '@/lib/nws';
import { cn } from '@/lib/utils';

// Shared condition glyph (home hourly strip + 7-day strip): stroke icon for
// a ConditionKind (the shortForecast → kind mapping lives in lib/nws).

export default function ConditionGlyph({ kind, className }: { kind: ConditionKind; className?: string }) {
  const common = {
    viewBox: '0 0 24 24',
    className: cn('size-5', className),
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
  switch (kind) {
    case 'sun':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      );
    case 'moon':
      return (
        <svg {...common}>
          <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" />
        </svg>
      );
    case 'partly':
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="3" />
          <path d="M9 3.5V5M3.5 9H5M5.2 5.2l1 1" />
          <path d="M9 19h8.5a3.5 3.5 0 0 0 .5-6.97A5 5 0 0 0 8.2 13.5 3 3 0 0 0 9 19Z" />
        </svg>
      );
    case 'cloud':
      return (
        <svg {...common}>
          <path d="M7 18h9.5a3.5 3.5 0 0 0 .5-6.97A5 5 0 0 0 7.2 12.5 3 3 0 0 0 7 18Z" />
        </svg>
      );
    case 'rain':
      return (
        <svg {...common}>
          <path d="M7 14h9.5a3.5 3.5 0 0 0 .5-6.97A5 5 0 0 0 7.2 8.5 3 3 0 0 0 7 14Z" />
          <path d="M9 17v2.5M13 17v2.5M17 17v2.5" />
        </svg>
      );
    case 'storm':
      return (
        <svg {...common}>
          <path d="M7 13h9.5a3.5 3.5 0 0 0 .5-6.97A5 5 0 0 0 7.2 7.5 3 3 0 0 0 7 13Z" />
          <path d="m12.5 13-2 4h3l-2 4" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M7 14h9.5a3.5 3.5 0 0 0 .5-6.97A5 5 0 0 0 7.2 8.5 3 3 0 0 0 7 14Z" />
          <path d="M9 17v2.5M13 17v2.5M17 17v2.5" strokeDasharray="1 2" />
        </svg>
      );
  }
}
