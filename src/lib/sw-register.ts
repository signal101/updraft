// Service-worker registration + connectivity hooks (v13 — outage hotfix).
// Registered ONLY in production builds (import.meta.env.PROD); the worker
// itself lives at public/sw.js and its routing rules are the unit-tested
// pure functions in src/lib/sw-rules.ts.
//
// Update flow (v13): register the PLAIN /sw.js URL — no per-build ?v=
// query. A changing script URL made every deploy uninstall/reinstall the
// worker and mass-delete caches mid-session; combined with forced reloads
// it produced reload churn and, for returning users, a bricked blank page.
// The v13 worker self-activates (unconditional skipWaiting), purges
// historical caches itself, and force-navigates open clients exactly once
// (rescue marker). Routine updates therefore need NO page-side machinery:
// open tabs keep running their build (assets live in the shared immutable
// cache) and pick up the new build on the next natural navigation.

import { useSyncExternalStore } from 'react';
import { SW_SCRIPT_URL } from './sw-rules';

/** Register the SW (production only). Safe to call in any environment —
 * no-ops in dev, on the server, and without SW support. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  // SW_SCRIPT_URL carries a STABLE ?v=N token — bump it only when sw.js
  // changes; it cache-busts the CDN edge cache that otherwise holds the
  // worker for hours (v13 outage lesson).
  navigator.serviceWorker.register(SW_SCRIPT_URL).catch(() => {
    /* registration failure is non-fatal — the app works without offline */
  });
}

// ---------------------------------------------------------- online status

function subscribeOnline(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** Live online/offline flag (navigator.onLine + window events). */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true, // server snapshot — assume online
  );
}
