import { useEffect, useState } from 'react';
import { getSavedLocation } from '@/lib/location';
import type { SavedLocation } from '@/lib/location';

/** Reactive saved-location state — updates when LocationModal saves. */
export function useSavedLocation(): SavedLocation | null {
  const [loc, setLoc] = useState<SavedLocation | null>(() => getSavedLocation());

  useEffect(() => {
    const onChange = () => setLoc(getSavedLocation());
    window.addEventListener('updraft:location', onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener('updraft:location', onChange);
      window.removeEventListener('storage', onChange);
    };
  }, []);

  return loc;
}
