// Global connectivity chip (v11 Wave 2B) — mounted once in Layout so every
// page (including /live) gets it:
//   - "OFFLINE — SHOWING CACHED DATA" (amber) when navigator.onLine flips
//     false; the service worker serves the shell + last-viewed tiles.
// Service-worker updates are SILENT (src/lib/sw-register.ts): a waiting
// worker is activated immediately and the page reloads once — no pill.

import { useOnlineStatus } from '@/lib/sw-register';

export default function ConnectivityChips() {
  const online = useOnlineStatus();
  if (online) return null;

  return (
    // Clears the 53px MobileTabBar on small screens; z above nav/tab (50),
    // below modals (Radix portals use 60+ in this codebase's tailwind scale).
    <div className="fixed bottom-[61px] left-3 z-[55] flex flex-col items-start gap-1.5 md:bottom-4">
      <span
        role="status"
        className="rounded-chip bg-amber-dim px-2 py-1 font-mono text-[10px] text-amber shadow-[0_2px_12px_rgba(0,0,0,0.45)]"
      >
        OFFLINE — SHOWING CACHED DATA
      </span>
    </div>
  );
}
