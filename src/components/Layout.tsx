import type { ReactNode } from 'react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import MobileTabBar from '@/components/MobileTabBar';
import ConnectivityChips from '@/components/ConnectivityChips';
import { useLenis } from '@/hooks/useLenis';
import { cn } from '@/lib/utils';

// App shell layout — children pattern (react-dev.md contract A):
// Layout renders {children}; App wraps <Routes> inside <Layout>.
// Navbar is sticky (in normal flow) — no page needs nav offset bookkeeping.
// fullBleed: Live route opts out of the max-width wrapper + footer.

export interface LayoutProps {
  children: ReactNode;
  /** Full-bleed pages (Live map): no max-width, no footer, no Lenis. */
  fullBleed?: boolean;
}

export default function Layout({ children, fullBleed = false }: LayoutProps) {
  useLenis(!fullBleed);

  return (
    <div
      className={cn(
        // overflow-x: clip (v10.6) — pre-reveal entrance transforms (e.g. the
        // Learn teaser strips' translateX(48px)) momentarily widen content
        // past the viewport, which makes mobile Chromium expand the layout
        // viewport (390 → 438px). `clip` is not a scroll container, so the
        // sticky header and full-bleed sections are unaffected.
        'flex min-h-[100dvh] flex-col overflow-x-clip bg-ground-0 text-ink-1',
        // Full-bleed (Live): bound the shell to exactly one viewport so the
        // flex-1 chain below resolves against a definite height. Without this,
        // flex-basis:0% items size to content and the page grows past 100dvh.
        fullBleed && 'h-[100dvh] overflow-hidden',
      )}
    >
      <Navbar />
      {fullBleed ? (
        <main className="flex min-h-0 flex-1 flex-col">{children}</main>
      ) : (
        <main className={cn('mx-auto w-full max-w-[1200px] flex-1 px-4 pb-16 md:px-6')}>{children}</main>
      )}
      {!fullBleed && <Footer />}
      <MobileTabBar />
      <ConnectivityChips />
    </div>
  );
}
