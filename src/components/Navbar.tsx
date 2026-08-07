import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useTheme } from '@/hooks/useTheme';
import { useSavedLocation } from '@/hooks/useSavedLocation';
import { useLocationModal } from '@/components/LocationModal';
import { useFetchReports } from '@/hooks/useFetchReports';
import { useNow } from '@/hooks/useNow';
import { globalFreshness, computeFreshness } from '@/lib/freshness';
import { relativeTime } from '@/lib/format';
import { getSpcWatches } from '@/lib/server';
import { cn } from '@/lib/utils';

// Header (design.md §7.1): sticky 56px → 48px after 24px scroll, bg-0 @92% +
// backdrop-blur, hairline bottom border. Wordmark · nav · global freshness
// clock · location chip · theme toggle.

const NAV = [
  { to: '/', label: 'Home' },
  { to: '/live', label: 'Live' },
  { to: '/learn', label: 'Learn' },
  { to: '/status', label: 'Status' },
  { to: '/about', label: 'About' },
];

function useShrunk(): boolean {
  const [shrunk, setShrunk] = useState(false);
  useEffect(() => {
    const onScroll = () => setShrunk(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return shrunk;
}

/** Pulsing dot on "Live" while any tornado/severe watch is active nationally. */
function useAnyWatchActive(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const check = () =>
      getSpcWatches()
        .then((r) => {
          if (!cancelled) setActive(r.watches.some((w) => w.kind === 'tornado' || w.kind === 'severe'));
        })
        .catch(() => {
          /* backend-pending — no dot */
        });
    check();
    const id = setInterval(check, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);
  return active;
}

const STATE_DOT: Record<string, string> = {
  fresh: 'bg-ok',
  aging: 'bg-aging',
  stale: 'bg-down',
  unknown: 'bg-unknown',
};

function GlobalFreshnessClock() {
  const reports = useFetchReports();
  const now = useNow(30_000);
  const { state, latestAt } = globalFreshness(now);

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="hidden h-8 cursor-pointer items-center gap-1.5 rounded-full bg-ground-2 px-2.5 font-mono text-[12px] text-ink-3 transition-colors duration-150 hover:text-ink-2 sm:inline-flex"
              aria-label="Data freshness overview"
            >
              <span className={cn('size-1.5 rounded-full', STATE_DOT[state])} />
              DATA {latestAt ? relativeTime(latestAt, now) : '—'}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-xs">
          Freshest data received across all panels. Click for per-source detail.
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-72 border-line bg-ground-2 p-3 shadow-drawer">
        <p className="label-caps mb-2 text-ink-3">Data freshness</p>
        {reports.length === 0 ? (
          <p className="text-[13px] text-ink-3">No feeds fetched yet on this page.</p>
        ) : (
          <ul className="space-y-1.5">
            {reports.map((r) => {
              const s = computeFreshness({ lastOk: r.at, cadenceSec: r.cadenceSec, stale: r.stale }, now);
              return (
                <li key={r.source} className="flex items-center gap-2 font-mono text-[12px]">
                  <span className={cn('size-1.5 rounded-full', STATE_DOT[s])} />
                  <span className="text-ink-2">{r.source}</span>
                  <span className="ml-auto text-ink-3">{relativeTime(r.at, now)}</span>
                </li>
              );
            })}
          </ul>
        )}
        <Link to="/status" className="mt-3 block text-[13px] text-amber hover:text-amber-hover">
          Full status →
        </Link>
      </PopoverContent>
    </Popover>
  );
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-chip border border-line text-ink-2 transition-colors duration-150 hover:border-line-strong hover:text-ink-1"
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" />
            </svg>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        {theme === 'dark' ? 'Light theme' : 'Dark theme'} — dark is the flagship.
      </TooltipContent>
    </Tooltip>
  );
}

export default function Navbar() {
  const shrunk = useShrunk();
  const watchActive = useAnyWatchActive();
  const location = useSavedLocation();
  const { openLocationModal } = useLocationModal();

  return (
    <header
      className={cn(
        'sticky top-0 z-50 border-b border-line bg-[color-mix(in_srgb,var(--bg-0)_92%,transparent)] backdrop-blur-[8px] transition-[height] duration-200',
      )}
    >
      <div
        className={cn(
          'mx-auto flex w-full max-w-[1200px] items-center gap-4 px-4 transition-[height] duration-200 md:px-6',
          shrunk ? 'h-12' : 'h-14',
        )}
      >
        {/* Wordmark — py-2/-my-2 widens the tap target to ~40px tall without
            shifting the visual layout (v10.6 tap-target pass). */}
        <Link to="/" className="-my-2 flex cursor-pointer items-center gap-2.5 py-2" aria-label="Updraft home">
          <img src="/logo.svg" alt="" className="size-6" />
          <span className="font-serif text-[20px] font-semibold tracking-[-0.01em] text-ink-1">Updraft</span>
        </Link>

        {/* Center nav (desktop) */}
        <nav className="mx-auto hidden items-center gap-1 md:flex" aria-label="Primary">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                cn(
                  'relative cursor-pointer rounded-chip px-3 py-1.5 text-[14px] font-medium transition-colors duration-150',
                  isActive
                    ? 'text-amber shadow-[inset_0_-2px_0_0_var(--accent)]'
                    : 'text-ink-2 hover:text-ink-1',
                )
              }
            >
              <span className="inline-flex items-center gap-1.5">
                {item.label}
                {item.label === 'Live' && watchActive && (
                  <span className="relative inline-flex size-1.5" aria-label="watches active">
                    <span className="absolute inline-flex h-full w-full animate-live-pulse rounded-full bg-tornado opacity-75" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-tornado" />
                  </span>
                )}
              </span>
            </NavLink>
          ))}
        </nav>

        {/* Right cluster */}
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <GlobalFreshnessClock />
          <button
            type="button"
            onClick={openLocationModal}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-chip border border-line px-2.5 text-[13px] text-ink-2 transition-colors duration-150 hover:border-line-strong hover:text-ink-1"
            aria-label="Change location"
          >
            <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <circle cx="12" cy="12" r="6" />
              <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
              <path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5" />
            </svg>
            <span className="max-w-[140px] truncate">{location ? location.name : 'Set location'}</span>
          </button>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
