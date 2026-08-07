import { useEffect } from 'react';
import Lenis from 'lenis';

// Lenis smooth scroll on content pages (design.md §5: lerp feel; disabled under
// prefers-reduced-motion and on Live where the map owns gestures).
export function useLenis(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lenis = new Lenis({ lerp: 0.11 });
    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
    };
  }, [enabled]);
}
