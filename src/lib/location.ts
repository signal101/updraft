// Location state: saved location → browser geolocation → CONUS fallback.
// Recent locations live in localStorage `updraft:locations:v1` (design.md §7.8).

export interface SavedLocation {
  name: string; // "Norman, Oklahoma"
  lat: number;
  lon: number;
  source: 'search' | 'geolocation';
}

const LOCATION_KEY = 'updraft:location:v1';
const RECENTS_KEY = 'updraft:locations:v1';
const MAX_RECENTS = 5;

/** Geographic center of CONUS — fallback when nothing resolves. */
export const CONUS_FALLBACK = { lat: 39.8283, lon: -98.5795, name: 'United States' };

export function getSavedLocation(): SavedLocation | null {
  try {
    const raw = localStorage.getItem(LOCATION_KEY);
    if (!raw) return null;
    const loc = JSON.parse(raw) as SavedLocation;
    if (typeof loc.lat !== 'number' || typeof loc.lon !== 'number') return null;
    return loc;
  } catch {
    return null;
  }
}

export function saveLocation(loc: SavedLocation): void {
  try {
    localStorage.setItem(LOCATION_KEY, JSON.stringify(loc));
    pushRecent(loc);
  } catch {
    /* storage blocked */
  }
  window.dispatchEvent(new CustomEvent<SavedLocation>('updraft:location', { detail: loc }));
}

export function clearSavedLocation(): void {
  try {
    localStorage.removeItem(LOCATION_KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event('updraft:location'));
}

export function getRecentLocations(): SavedLocation[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    return raw ? (JSON.parse(raw) as SavedLocation[]) : [];
  } catch {
    return [];
  }
}

function pushRecent(loc: SavedLocation): void {
  const recents = getRecentLocations().filter((r) => r.name !== loc.name);
  recents.unshift(loc);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents.slice(0, MAX_RECENTS)));
  } catch {
    /* ignore */
  }
}

/** Reverse-ish label for a geolocation fix (NWS relativeLocation supplies names later). */
export function requestGeolocation(timeoutMs = 3000): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('geolocation-unavailable'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      timeout: timeoutMs,
      maximumAge: 10 * 60 * 1000,
    });
  });
}
