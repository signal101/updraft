import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { TRPCProvider } from '@/providers/trpc';
import { registerServiceWorker } from '@/lib/sw-register';

// Offline shell + tile/API caching (v11 Wave 2B) — production builds only
// (the call itself no-ops outside PROD and without SW support).
registerServiceWorker();

// No StrictMode (react-dev.md: canvas/effect double-run).
createRoot(document.getElementById('root')!).render(
  <TRPCProvider>
    <App />
  </TRPCProvider>,
);

// Boot-guard handshake (see the watchdog inline script in index.html):
// a committed first frame marks the app alive so the watchdog never
// reloads a healthy page, and clears any leftover failure counter.
requestAnimationFrame(() => {
  (window as unknown as { __udBooted?: boolean }).__udBooted = true;
  try {
    sessionStorage.removeItem('ud-boot-guard');
  } catch {
    /* ignore */
  }
});
