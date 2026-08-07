// L2 engine status hook (Wave 3A) — polls /api/l2/{site}/status while a
// single-site reflectivity selection is on the map. The server answers 202
// for cold volumes, and MapLibre treats non-200 tiles as errors, so the
// raster source is GATED here: 'downloading' → no L2 source (chip shows
// progress), 'ready' → mount L2 tiles, 'error' → IEM fallback.

import { useEffect, useRef, useState } from 'react';
import {
  L2_FRAMES_REFRESH_MS,
  L2_STATUS_POLL_MS,
  L2_STATUS_REFRESH_MS,
  l2FramesUrl,
  l2StatusUrl,
  parseL2Frames,
  parseL2Status,
} from '@/lib/l2';
import type { L2EngineState, L2Frame, L2ProductId, L2Status } from '@/lib/l2';

export interface L2EngineStatus {
  state: L2EngineState;
  status: L2Status | null;
}

/**
 * Poll the engine status for `site` (null/undefined → idle, no polling).
 * Polls fast (5 s) while a volume downloads, slow (60 s) once ready so the
 * client rides volume swaps onto fresh tiles.
 */
export function useL2Status(site: string | null, enabled: boolean): L2EngineStatus {
  const [engine, setEngine] = useState<L2EngineStatus>({ state: 'idle', status: null });
  const stateRef = useRef<L2EngineState>('idle');
  const reqRef = useRef(0);

  useEffect(() => {
    if (!enabled || !site) {
      stateRef.current = 'idle';
      setEngine({ state: 'idle', status: null });
      return;
    }
    let cancelled = false;
    let timer = 0;
    const req = ++reqRef.current;

    const apply = (next: L2EngineStatus) => {
      stateRef.current = next.state;
      setEngine(next);
    };

    const tick = async () => {
      try {
        const res = await fetch(l2StatusUrl(site), {
          signal: AbortSignal.timeout(10_000),
          cache: 'no-store',
        });
        if (cancelled || reqRef.current !== req) return;
        if (!res.ok) {
          apply({ state: 'error', status: null });
        } else {
          const status = parseL2Status(await res.json());
          if (status) apply({ state: status.state, status });
        }
      } catch {
        if (cancelled || reqRef.current !== req) return;
        apply({ state: 'error', status: null });
      }
      if (!cancelled && reqRef.current === req) {
        const delay = stateRef.current === 'ready' ? L2_STATUS_REFRESH_MS : L2_STATUS_POLL_MS;
        timer = window.setTimeout(() => void tick(), delay);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [site, enabled]);

  return engine;
}

export interface L2LoopState {
  /** ALL catalog frames (ready + still-prefetching). */
  frames: L2Frame[];
  /** Frames actually serving tiles for the active product. */
  readyFrames: L2Frame[];
  cap: number;
}

/**
 * Poll the site-loop frame list (/api/l2/{site}/frames?product=…) while the
 * engine is ready. The archive prefetch lands progressively, so frames flip
 * ready one by one — the transport bar grows and the chip counts down.
 */
export function useL2Frames(
  site: string | null,
  product: L2ProductId,
  enabled: boolean,
): L2LoopState {
  const [loop, setLoop] = useState<L2LoopState>({ frames: [], readyFrames: [], cap: 0 });
  const reqRef = useRef(0);

  useEffect(() => {
    if (!enabled || !site) {
      setLoop({ frames: [], readyFrames: [], cap: 0 });
      return;
    }
    let cancelled = false;
    let timer = 0;
    const req = ++reqRef.current;

    const tick = async () => {
      try {
        const res = await fetch(l2FramesUrl(site, product), {
          signal: AbortSignal.timeout(10_000),
          cache: 'no-store',
        });
        if (cancelled || reqRef.current !== req) return;
        if (res.ok) {
          const parsed = parseL2Frames(await res.json());
          if (parsed) {
            setLoop({
              frames: parsed.frames,
              readyFrames: parsed.frames.filter((f) => f.ready),
              cap: parsed.cap,
            });
          }
        }
      } catch {
        /* frame list is best-effort — the status hook owns engine health */
      }
      if (!cancelled && reqRef.current === req) {
        timer = window.setTimeout(() => void tick(), L2_FRAMES_REFRESH_MS);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [site, product, enabled]);

  return loop;
}
