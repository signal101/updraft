// GENERATED from research/raob.geojson (IEM RAOB network metadata), 2026-08-03.
// Id derivation rule, validated against the live raob.py API:
//   - features whose sid starts with "_" are NWS "Area" sounding hubs;
//     the raob.py id is the LAST 4-letter token of `sname`
//     (e.g. "Aberdeen Area -- KHON KABR" -> KABR; "San Diego Area -- KNZY
//      KSAN KNKX" -> KNKX).
//   - all other features use their own 4-char sid directly (e.g. KABQ).
// Only stations that returned a real profile from raob.py within the
// validation window (2026-07-30..2026-08-03) are included, so the picker
// never defaults to a dead site. Rule validated live for KOUN, KMPX,
// KABR, KJAX, KBIS (+ KEPZ, KABQ, KAMA, KOKX, KSLC, KNKX).

import type { RaobStationMeta } from '../../contracts/raob';

export const RAOB_STATIONS: RaobStationMeta[] = [
  { id: 'KABQ', name: 'Albuquerque', state: 'NM', lat: 35.05, lon: -106.6 },
  { id: 'KABR', name: 'Aberdeen', state: 'SD', lat: 44.9, lon: -98.4 },
  { id: 'KAMA', name: 'Amarillo', state: 'TX', lat: 35.23, lon: -101.7 },
  { id: 'KAPX', name: 'Alpena', state: 'MI', lat: 45.07, lon: -82.4 },
  { id: 'KBIS', name: 'Bismarck', state: 'ND', lat: 46.77, lon: -100.7 },
  { id: 'KBMX', name: 'Birmingham', state: 'AL', lat: 33.18, lon: -86.78 },
  { id: 'KBNA', name: 'Nashville', state: 'TN', lat: 36.13, lon: -86.6 },
  { id: 'KBOI', name: 'Boise', state: 'ID', lat: 43.57, lon: -116.2 },
  { id: 'KBRO', name: 'Brownsville Intl', state: 'TX', lat: 25.9, lon: -97.4 },
  { id: 'KBUF', name: 'Buffalo', state: 'NY', lat: 42.93, lon: -78.7 },
  { id: 'KCAR', name: 'Caribou', state: 'ME', lat: 46.87, lon: -68 },
  { id: 'KCHS', name: 'Charleston', state: 'SC', lat: 32.9, lon: -80 },
  { id: 'KCRP', name: 'Corpus Christi', state: 'TX', lat: 27.73, lon: -97.34 },
  { id: 'KDDC', name: 'Dodge City', state: 'KS', lat: 37.77, lon: -99.9 },
  { id: 'KDRT', name: 'Del Rio', state: 'TX', lat: 29.37, lon: -100.84 },
  { id: 'KDTX', name: 'Detroit', state: 'MI', lat: 42.72, lon: -83.43 },
  { id: 'KDVN', name: 'Davenport', state: 'IA', lat: 41.62, lon: -90.5 },
  { id: 'KEPZ', name: 'Santa Teresa', state: 'NM', lat: 31.87, lon: -106.7 },
  { id: 'KFFC', name: 'Peachtree City', state: 'GA', lat: 33.37, lon: -84.5 },
  { id: 'KFGZ', name: 'Flagstaff', state: 'AZ', lat: 35.23, lon: -111.8 },
  { id: 'KFWD', name: 'Fort Worth', state: 'TX', lat: 32.831, lon: -97.291 },
  { id: 'KGGW', name: 'Glasgow', state: 'MT', lat: 48.22, lon: -106.6 },
  { id: 'KGJT', name: 'Grand Junction', state: 'CO', lat: 39.13, lon: -108.5 },
  { id: 'KGSO', name: 'Greensboro', state: 'NC', lat: 36.08, lon: -79.9 },
  { id: 'KGYX', name: 'Gray', state: 'ME', lat: 43.89, lon: -70.26 },
  { id: 'KIAD', name: 'Washington / Dulles', state: 'VA', lat: 38.95, lon: -77.4 },
  { id: 'KILN', name: 'Cincinnati / Wilmington', state: 'OH', lat: 39.43, lon: -83.8 },
  { id: 'KILX', name: 'Lincoln', state: 'IL', lat: 40.15, lon: -88.6 },
  { id: 'KINL', name: 'International Falls', state: 'MN', lat: 48.57, lon: -93.3 },
  { id: 'KJAN', name: 'Jackson', state: 'MS', lat: 32.32, lon: -90.08 },
  { id: 'KJAX', name: 'Jacksonville', state: 'FL', lat: 30.5, lon: -81.7 },
  { id: 'KLBF', name: 'North Platte', state: 'NE', lat: 41.13, lon: -100.6 },
  { id: 'KLCH', name: 'Lake Charles', state: 'LA', lat: 30.12, lon: -93.2 },
  { id: 'KLKN', name: 'Elko', state: 'NV', lat: 40.87, lon: -114.2 },
  { id: 'KLZK', name: 'Little Rock', state: 'AR', lat: 34.83, lon: -92.2 },
  { id: 'KMAF', name: 'Midland', state: 'TX', lat: 31.95, lon: -102.2 },
  { id: 'KMFL', name: 'Miami', state: 'FL', lat: 25.75, lon: -79.6 },
  { id: 'KMFR', name: 'Medford', state: 'OR', lat: 42.37, lon: -122.8 },
  { id: 'KMHX', name: 'Newport', state: 'NC', lat: 34.78, lon: -76.88 },
  { id: 'KMPX', name: 'Chanhassen', state: 'MN', lat: 44.83, lon: -93.55 },
  { id: 'KNKX', name: 'San Diego / Miramar', state: 'CA', lat: 32.85, lon: -117.1 },
  { id: 'KOAK', name: 'Oakland', state: 'CA', lat: 37.73, lon: -122.2 },
  { id: 'KOAX', name: 'Omaha / Valley', state: 'NE', lat: 41.32, lon: -95.6 },
  { id: 'KOKX', name: 'Upton', state: 'NY', lat: 40.8656, lon: -72.8645 },
  { id: 'KOUN', name: 'Norman', state: 'OK', lat: 35.22, lon: -97.4 },
  { id: 'KPIT', name: 'Pittsburgh Intl', state: 'PA', lat: 40.5, lon: -80.2 },
  { id: 'KREV', name: 'Reno', state: 'NV', lat: 39.57, lon: -118.2 },
  { id: 'KRIW', name: 'Riverton', state: 'WY', lat: 43.07, lon: -108.4 },
  { id: 'KRNK', name: 'Roanoke', state: 'VA', lat: 37.2, lon: -79.5 },
  { id: 'KSGF', name: 'Springfield', state: 'MO', lat: 37.23, lon: -93.3 },
  { id: 'KSHV', name: 'Shreveport', state: 'LA', lat: 32.47, lon: -93.8 },
  { id: 'KSLC', name: 'Salt Lake City', state: 'UT', lat: 40.78, lon: -111.9 },
  { id: 'KSLE', name: 'Salem', state: 'OR', lat: 44.92, lon: -123 },
  { id: 'KTBW', name: 'Tampa Bay Area', state: 'FL', lat: 27.7, lon: -82.4 },
  { id: 'KTFX', name: 'Great Falls', state: 'MT', lat: 47.46, lon: -110.6 },
  { id: 'KTOP', name: 'Topeka', state: 'KS', lat: 39.07, lon: -95.6 },
  { id: 'KUIL', name: 'Quillayute State', state: 'WA', lat: 47.95, lon: -124.5 },
  { id: 'KUNR', name: 'Rapid City', state: 'SD', lat: 44.07, lon: -102.8 },
  { id: 'KVBG', name: 'Vandenberg AFB', state: 'CA', lat: 34.73, lon: -120.5 },
  { id: 'KVEF', name: 'Las Vegas', state: 'NV', lat: 36.047, lon: -115.1845 },
  { id: 'PADQ', name: 'Kodiak', state: 'AK', lat: 57.75, lon: -152.4 },
  { id: 'PAKN', name: 'King Salmon', state: 'AK', lat: 58.68, lon: -156.6 },
  { id: 'PANC', name: 'Anchorage', state: 'AK', lat: 61.17, lon: -150 },
  { id: 'PHLI', name: 'Lihue', state: 'HI', lat: 21.9933, lon: -159.3467 },
];

export const RAOB_STATION_BY_ID: ReadonlyMap<string, RaobStationMeta> = new Map(
  RAOB_STATIONS.map((s) => [s.id, s]),
);
