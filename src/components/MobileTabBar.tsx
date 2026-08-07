import { NavLink } from 'react-router';
import { cn } from '@/lib/utils';

// Bottom tab bar (design.md §8, <768px): 5 items, icon + label, safe-area inset.

function TabIcon({ name }: { name: string }) {
  const common = {
    viewBox: '0 0 24 24',
    className: 'size-5',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
  switch (name) {
    case 'home':
      return (
        <svg {...common}>
          <path d="M4 11.5 12 4l8 7.5" />
          <path d="M6.5 10v9.5h11V10" />
        </svg>
      );
    case 'live':
      return (
        <svg {...common}>
          <path d="M12 12 19 5" />
          <path d="M12 12a7 7 0 1 0 7-7" />
          <path d="M12 12a3.5 3.5 0 1 0 3.5-3.5" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'learn':
      return (
        <svg {...common}>
          <path d="M12 6.5C10.5 5 8.5 4.5 4.5 4.5v14c4 0 6 .5 7.5 2 1.5-1.5 3.5-2 7.5-2v-14c-4 0-6 .5-7.5 2Z" />
          <path d="M12 6.5v14" />
        </svg>
      );
    case 'status':
      return (
        <svg {...common}>
          <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5" />
          <circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

const TABS = [
  { to: '/', label: 'Home', icon: 'home' },
  { to: '/live', label: 'Live', icon: 'live' },
  { to: '/learn', label: 'Learn', icon: 'learn' },
  { to: '/status', label: 'Status', icon: 'status' },
  { to: '/about', label: 'About', icon: 'about' },
];

export default function MobileTabBar() {
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-[color-mix(in_srgb,var(--bg-0)_95%,transparent)] backdrop-blur-[8px] md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="grid grid-cols-5">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.to === '/'}
            className={({ isActive }) =>
              cn(
                'flex min-h-[52px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors duration-150',
                isActive ? 'text-amber' : 'text-ink-3 hover:text-ink-2',
              )
            }
          >
            <TabIcon name={tab.icon} />
            {tab.label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
