// Status page infrastructure (private to the Status page):
//  - browser-direct probes for the two feeds that never touch the tRPC proxy
//    (NWS point forecast via src/lib/nws.ts, IEM NEXRAD tile via Image load),
//  - a client-observed check history persisted to localStorage so the uptime
//    visualization is honest: it shows what THIS browser has observed, not a
//    24/7 server-side monitor (the MVP has no status database).

import { useEffect, useRef, useState } from 'react';
import { getPointForecast } from '@/lib/nws';

export type SourceCheckState = 'ok' | 'degraded' | 'down' | 'unknown';

export interface SourceCheck {
  state: SourceCheckState;
  lastOk: string | null; // ISO
  latencyMs: number | null;
  cadenceSec: number;
  detail?: string;
}

export interface CheckRecord {
  t: number; // epoch ms
  state: SourceCheckState;
  latencyMs: number | null;
}

/** One row of the Status source-health table (server-reported or browser-probed). */
export interface StatusRow extends SourceCheck {
  id: string; // 'nws-alerts' | 'nws-forecast' | 'spc-outlook' | 'iem-radar' | 'probsevere' | 'spc-watch'
  name: string;
  endpoint: string; // mono domain/path, copyable in the detail drawer
  upstreamUrl: string; // external upstream status/docs link
  powers: Array<{ label: string; to: string }>; // Updraft features depending on this feed
  lose: string; // plain-language "what you lose if down" — the doctrine column
  learnChapter?: number; // relevant textbook chapter
  browserDirect?: boolean; // probed from this browser, not the server aggregator
}

// ------------------------------------------------------------------- probes

// Fixed CONUS point for the NWS probe (api-contract.md: browser-direct feed).
const NWS_PROBE_POINT = { lat: 39.0, lon: -98.0 };
// One real IEM NEXRAD composite tile (z/x/y over the central CONUS point).
const IEM_TILE_URL = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-0/4/3/6.png';
const PROBE_TIMEOUT_MS = 8_000;

async function probeNwsForecast(): Promise<number> {
  const t0 = performance.now();
  await getPointForecast(NWS_PROBE_POINT.lat, NWS_PROBE_POINT.lon);
  return Math.round(performance.now() - t0);
}

function probeIemTile(): Promise<number> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const img = new Image();
    const timer = setTimeout(() => {
      img.src = '';
      reject(new Error('timeout'));
    }, PROBE_TIMEOUT_MS);
    img.onload = () => {
      clearTimeout(timer);
      resolve(Math.round(performance.now() - t0));
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('tile load failed'));
    };
    // cache-buster so the probe measures the service, not the browser cache
    img.src = `${IEM_TILE_URL}?probe=${Date.now()}`;
  });
}

export interface BrowserProbes {
  nwsForecast: SourceCheck;
  iemRadar: SourceCheck;
}

const INITIAL_PROBES: BrowserProbes = {
  nwsForecast: { state: 'unknown', lastOk: null, latencyMs: null, cadenceSec: 3600, detail: 'Probing…' },
  iemRadar: { state: 'unknown', lastOk: null, latencyMs: null, cadenceSec: 300, detail: 'Probing…' },
};

/** Polls the two browser-direct feeds on a 60s cycle. */
export function useBrowserProbes(intervalMs = 60_000): BrowserProbes {
  const [probes, setProbes] = useState<BrowserProbes>(INITIAL_PROBES);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const [nws, iem] = await Promise.allSettled([probeNwsForecast(), probeIemTile()]);
      if (cancelled) return;
      setProbes((prev) => ({
        nwsForecast:
          nws.status === 'fulfilled'
            ? { state: 'ok', lastOk: new Date().toISOString(), latencyMs: nws.value, cadenceSec: 3600 }
            : {
                state: 'down',
                lastOk: prev.nwsForecast.lastOk,
                latencyMs: null,
                cadenceSec: 3600,
                detail: 'Probe failed — api.weather.gov unreachable from this browser.',
              },
        iemRadar:
          iem.status === 'fulfilled'
            ? { state: 'ok', lastOk: new Date().toISOString(), latencyMs: iem.value, cadenceSec: 300 }
            : {
                state: 'down',
                lastOk: prev.iemRadar.lastOk,
                latencyMs: null,
                cadenceSec: 300,
                detail: 'Probe failed — IEM tile service unreachable from this browser.',
              },
      }));
    };
    run();
    const id = setInterval(run, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [intervalMs]);

  return probes;
}

// ------------------------------------------------------------------ history

const HISTORY_KEY = 'updraft:status-history:v1';
const MAX_RECORDS_PER_SOURCE = 400; // ~4 days at the fastest poll cadence

type HistoryMap = Record<string, CheckRecord[]>;

function readHistory(): HistoryMap {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryMap) : {};
  } catch {
    return {};
  }
}

/**
 * Observed check history per source id, recorded while this browser has
 * Updraft open. `record` appends the current snapshot (called by the Status
 * page whenever checks land); the returned map re-reads on each record.
 */
export function useStatusHistory(): {
  history: HistoryMap;
  record: (checks: Record<string, SourceCheck>) => void;
} {
  const [history, setHistory] = useState<HistoryMap>(() => readHistory());
  const lastWrite = useRef(0);

  const record = (checks: Record<string, SourceCheck>) => {
    const now = Date.now();
    if (now - lastWrite.current < 15_000) return; // coalesce identical poll bursts
    lastWrite.current = now;
    setHistory((prev) => {
      const next: HistoryMap = { ...prev };
      for (const [id, c] of Object.entries(checks)) {
        const list = [...(next[id] ?? []), { t: now, state: c.state, latencyMs: c.latencyMs }];
        next[id] = list.slice(-MAX_RECORDS_PER_SOURCE);
      }
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        /* storage full/blocked — history is best-effort */
      }
      return next;
    });
  };

  return { history, record };
}
