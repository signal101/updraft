import type { ReactNode } from 'react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import MobileTabBar from '@/components/MobileTabBar';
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
    <div className="flex min-h-[100dvh] flex-col bg-ground-0 text-ink-1">
      <Navbar />
      {fullBleed ? (
        <main className="flex min-h-0 flex-1 flex-col">{children}</main>
      ) : (
        <main className={cn('mx-auto w-full max-w-[1200px] flex-1 px-4 pb-16 md:px-6')}>{children}</main>
      )}
      {!fullBleed && <Footer />}
      <MobileTabBar />
    </div>
  );
}
