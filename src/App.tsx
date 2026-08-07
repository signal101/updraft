import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router';
import { TooltipProvider } from '@/components/ui/tooltip';
import Layout from '@/components/Layout';
import { ExplainProvider } from '@/components/ExplainDrawer';
import { LocationModalProvider } from '@/components/LocationModal';
import Home from '@/pages/Home';

// Route-level code-splitting: the landing page ships in the eager bundle;
// every other surface (notably /live with its map stack) loads on demand.
const Live = lazy(() => import('@/pages/Live'));
const Learn = lazy(() => import('@/pages/Learn'));
const Status = lazy(() => import('@/pages/Status'));
const About = lazy(() => import('@/pages/About'));

function RouteFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Loading page">
      <span className="font-mono text-[12px] tracking-wide text-ink-3">Loading…</span>
    </div>
  );
}

// Layout contract: children pattern (react-dev.md A) — Layout renders
// {children}; Routes are wrapped inside. Live opts out of the max-width
// wrapper via Layout's fullBleed prop.

function Shell() {
  const location = useLocation();
  const fullBleed = location.pathname.startsWith('/live');
  return (
    <Layout fullBleed={fullBleed}>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/live" element={<Live />} />
          <Route path="/learn" element={<Learn />} />
          <Route path="/status" element={<Status />} />
          <Route path="/about" element={<About />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <TooltipProvider delayDuration={200}>
        <ExplainProvider>
          <LocationModalProvider>
            <Shell />
          </LocationModalProvider>
        </ExplainProvider>
      </TooltipProvider>
    </BrowserRouter>
  );
}
