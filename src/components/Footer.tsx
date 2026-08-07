import { Link } from 'react-router';
import { useNow } from '@/hooks/useNow';
import { formatUtcDateTime } from '@/lib/format';

// Footer (design.md §7.1): 3 cols — brand blurb, sitemap, credits + disclaimer.
// Bottom mono line: build version + ticking UTC clock.

const BUILD = 'mvp-0.1.0';

export default function Footer() {
  const now = useNow(1_000);

  return (
    <footer className="border-t border-line bg-ground-0">
      <div className="mx-auto grid w-full max-w-[1200px] gap-8 px-4 py-10 pb-24 md:grid-cols-3 md:px-6 md:pb-10">
        <div>
          <div className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="" className="size-5" />
            <span className="font-serif text-[18px] font-semibold text-ink-1">Updraft</span>
          </div>
          <p className="mt-3 text-[14px] leading-[1.5] text-ink-3">
            Free data. Real science. No hype.
            <br />
            Tornado science education, live severe-weather analysis, and free forecasts — one dark-first platform.
          </p>
        </div>
        <nav aria-label="Footer">
          <p className="label-caps mb-3 text-ink-3">Site</p>
          <ul className="space-y-2 text-[14px]">
            {[
              { to: '/', label: 'Home — today at a glance' },
              { to: '/live', label: 'Live — the analysis map' },
              { to: '/learn', label: 'Learn — the 15-chapter textbook' },
              { to: '/status', label: 'Status — data source health' },
              { to: '/about', label: 'About — mission & credits' },
            ].map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="text-ink-2 transition-colors duration-150 hover:text-amber">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div>
          <p className="label-caps mb-3 text-ink-3">Data & honesty</p>
          <p className="text-[14px] leading-[1.5] text-ink-3">
            Data: NOAA · National Weather Service · Storm Prediction Center · Iowa State IEM. Photography credits on the{' '}
            <Link to="/about" className="text-ink-2 underline decoration-line-strong underline-offset-2 hover:text-amber">
              About page
            </Link>
            .
          </p>
          <p className="mt-3 text-[13px] leading-[1.5] text-ink-3">
            Updraft is an educational and analysis tool — not for operational life-safety decisions. For warnings, rely
            on the NWS and local officials.
          </p>
        </div>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex w-full max-w-[1200px] items-center justify-between px-4 py-3 pb-20 font-mono text-[12px] text-ink-3 md:px-6 md:pb-3">
          <span>BUILD {BUILD}</span>
          <span suppressHydrationWarning>{formatUtcDateTime(now)}</span>
        </div>
      </div>
    </footer>
  );
}
