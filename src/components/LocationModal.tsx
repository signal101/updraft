import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getRecentLocations, saveLocation, requestGeolocation } from '@/lib/location';
import type { SavedLocation } from '@/lib/location';
import { cn } from '@/lib/utils';

// Search/Location Modal (design.md §7.8): centered 480px dialog, single icon
// input, recent locations (localStorage), "Use my location", keyboard nav.
// Geocoding: Nominatim client-side, 300ms debounce, US results prioritized.

interface LocationModalContextValue {
  openLocationModal: () => void;
  closeLocationModal: () => void;
}

const LocationModalContext = createContext<LocationModalContextValue | null>(null);

export function useLocationModal(): LocationModalContextValue {
  const ctx = useContext(LocationModalContext);
  if (!ctx) throw new Error('useLocationModal must be used inside <LocationModalProvider>');
  return ctx;
}

interface NominatimResult {
  display_name: string;
  lat: string;
  lon: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
  };
}

function shortName(r: NominatimResult): string {
  const a = r.address;
  if (a) {
    const place = a.city ?? a.town ?? a.village ?? a.county;
    if (place && a.state) return `${place}, ${a.state}`;
  }
  return r.display_name.split(',').slice(0, 2).join(',');
}

export function LocationModalProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [recents, setRecents] = useState<SavedLocation[]>([]);
  const debounceRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const openLocationModal = useCallback(() => {
    setRecents(getRecentLocations());
    setOpen(true);
  }, []);
  const closeLocationModal = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ openLocationModal, closeLocationModal }), [openLocationModal, closeLocationModal]);

  // Debounced Nominatim search (300ms)
  useEffect(() => {
    if (!open) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = window.setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&limit=5&addressdetails=1&countrycodes=us`;
        // Cap the wait: a hung geocoder must resolve to the empty state, not
        // spin on "SEARCHING…" forever. AbortSignal.any marries the manual
        // abort (new query) with an 8s timeout.
        const res = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'updraft (severe-weather education app)' },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!res.ok) throw new Error(`geocoder ${res.status}`);
        const json = (await res.json()) as NominatimResult[];
        setResults(json);
      } catch {
        if (!controller.signal.aborted) setResults([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, open]);

  const choose = useCallback(
    (loc: SavedLocation) => {
      saveLocation(loc);
      setQuery('');
      setResults([]);
      setOpen(false);
    },
    [],
  );

  const useMyLocation = useCallback(async () => {
    setGeoBusy(true);
    setGeoError(null);
    try {
      const pos = await requestGeolocation(5000);
      const { latitude, longitude } = pos.coords;
      // Reverse-geocode for a friendly name; fall back to coordinates.
      let name = `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`,
          { headers: { Accept: 'application/json', 'User-Agent': 'updraft (severe-weather education app)' } },
        );
        if (res.ok) {
          const json = (await res.json()) as NominatimResult;
          name = shortName(json);
        }
      } catch {
        /* keep coordinate name */
      }
      choose({ name, lat: latitude, lon: longitude, source: 'geolocation' });
    } catch {
      setGeoError('Location unavailable — check browser permission, or search above.');
    } finally {
      setGeoBusy(false);
    }
  }, [choose]);

  return (
    <LocationModalContext.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(480px,calc(100vw-32px))] border-line bg-ground-2 p-0 shadow-modal sm:max-w-[480px]">
          <DialogHeader className="border-b border-line px-5 py-4 text-left">
            <DialogTitle className="font-serif text-[20px] font-semibold text-ink-1">Set your location</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 px-5 py-4">
            <div className="relative">
              <svg viewBox="0 0 24 24" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 4.5 4.5" />
              </svg>
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search city, ZIP, or place…"
                aria-label="Search for a location"
                className="h-11 w-full rounded-chip border border-line bg-ground-1 pr-3 pl-9 text-[15px] text-ink-1 placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
              />
            </div>

            {searching && <p className="font-mono text-[12px] text-ink-3">SEARCHING…</p>}

            {!searching && results.length > 0 && (
              <ul className="divide-y divide-line overflow-hidden rounded-chip border border-line" role="listbox" aria-label="Search results">
                {results.map((r, i) => (
                  <li key={`${r.lat},${r.lon}-${i}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected="false"
                      onClick={() => choose({ name: shortName(r), lat: parseFloat(r.lat), lon: parseFloat(r.lon), source: 'search' })}
                      className="flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2.5 text-left transition-colors duration-150 hover:bg-ground-3"
                    >
                      <span className="text-[14px] font-medium text-ink-1">{shortName(r)}</span>
                      <span className="truncate font-mono text-[11px] text-ink-3">{r.display_name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {!searching && query.trim().length >= 2 && results.length === 0 && (
              <p className="text-[13px] text-ink-3">No US matches — try a nearby city or ZIP.</p>
            )}

            {query.trim().length < 2 && recents.length > 0 && (
              <div>
                <p className="label-caps mb-2 text-ink-3">Recent</p>
                <ul className="divide-y divide-line overflow-hidden rounded-chip border border-line">
                  {recents.map((r) => (
                    <li key={r.name}>
                      <button
                        type="button"
                        onClick={() => choose(r)}
                        className="flex w-full cursor-pointer items-center justify-between px-3 py-2.5 text-left transition-colors duration-150 hover:bg-ground-3"
                      >
                        <span className="text-[14px] text-ink-1">{r.name}</span>
                        <span className="font-mono text-[11px] text-ink-3">
                          {r.lat.toFixed(2)}, {r.lon.toFixed(2)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <button
              type="button"
              onClick={useMyLocation}
              disabled={geoBusy}
              className={cn(
                'flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-chip border border-line text-[14px] font-medium text-ink-1 transition-colors duration-150 hover:border-line-strong hover:bg-ground-3',
                geoBusy && 'opacity-60',
              )}
            >
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="12" cy="12" r="6" />
                <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
                <path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5" />
              </svg>
              {geoBusy ? 'Locating…' : 'Use my location'}
            </button>
            {geoError && <p className="text-[13px] text-[var(--stale-text)]">{geoError}</p>}
          </div>
        </DialogContent>
      </Dialog>
    </LocationModalContext.Provider>
  );
}

export default LocationModalProvider;
