import { describe, expect, it } from 'vitest';
import { parseObservation, pairDailyPeriods, dayAbbrev, dayLabel } from './nws';
import type { NwsPeriod } from './nws';

// Realistic /observations/latest payload shape (trimmed). NWS frequently
// emits value:null — windGust and textDescription gaps are the common case.
const OBS_FIXTURE = {
  id: 'https://api.weather.gov/stations/KOKC/observations/2026-08-02T19:53:00+00:00',
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [-97.6, 35.39] },
  properties: {
    station: 'https://api.weather.gov/stations/KOKC',
    timestamp: '2026-08-02T19:53:00+00:00',
    textDescription: 'Partly Cloudy',
    temperature: { unitCode: 'wmoUnit:degC', value: 33.9 },
    dewpoint: { unitCode: 'wmoUnit:degC', value: 21.1 },
    windDirection: { unitCode: 'wmoUnit:degree_(angle)', value: 180 },
    windSpeed: { unitCode: 'wmoUnit:km_h-1', value: 16.56 },
    windGust: { unitCode: 'wmoUnit:km_h-1', value: null },
    barometricPressure: { unitCode: 'wmoUnit:Pa', value: 101320 },
    relativeHumidity: { unitCode: 'wmoUnit:percent', value: 47.6 },
  },
};

describe('parseObservation', () => {
  it('parses a realistic payload with unit conversions', () => {
    const obs = parseObservation(OBS_FIXTURE);
    expect(obs).not.toBeNull();
    expect(obs!.stationId).toBe('KOKC');
    expect(obs!.timestamp).toBe('2026-08-02T19:53:00+00:00');
    expect(obs!.temperatureC).toBeCloseTo(33.9);
    expect(obs!.temperatureF).toBeCloseTo(93.02, 1);
    expect(obs!.dewpointC).toBeCloseTo(21.1);
    expect(obs!.dewpointF).toBeCloseTo(69.98, 1);
    expect(obs!.windDirectionDeg).toBe(180);
    expect(obs!.windSpeedKmh).toBeCloseTo(16.56);
    expect(obs!.windSpeedMph).toBeCloseTo(10.29, 1);
    expect(obs!.pressurePa).toBe(101320);
    expect(obs!.pressureMb).toBeCloseTo(1013.2);
    expect(obs!.humidityPct).toBeCloseTo(47.6);
    expect(obs!.textDescription).toBe('Partly Cloudy');
  });

  it('null-value fields parse to null, never NaN', () => {
    const obs = parseObservation(OBS_FIXTURE)!;
    expect(obs.gustKmh).toBeNull();
    expect(obs.gustMph).toBeNull();

    const sparse = parseObservation({
      properties: {
        station: 'https://api.weather.gov/stations/KDAL',
        timestamp: '2026-08-02T19:53:00+00:00',
        temperature: { unitCode: 'wmoUnit:degC', value: null },
        dewpoint: { unitCode: 'wmoUnit:degC', value: null },
        windDirection: { unitCode: 'wmoUnit:degree_(angle)', value: null },
        windSpeed: { unitCode: 'wmoUnit:km_h-1', value: null },
        windGust: null,
        barometricPressure: { unitCode: 'wmoUnit:Pa', value: null },
        relativeHumidity: { unitCode: 'wmoUnit:percent', value: null },
        textDescription: '',
      },
    })!;
    expect(sparse.temperatureC).toBeNull();
    expect(sparse.temperatureF).toBeNull();
    expect(sparse.dewpointF).toBeNull();
    expect(sparse.windDirectionDeg).toBeNull();
    expect(sparse.windSpeedMph).toBeNull();
    expect(sparse.pressurePa).toBeNull();
    expect(sparse.pressureMb).toBeNull();
    expect(sparse.humidityPct).toBeNull();
    expect(sparse.textDescription).toBeNull();
  });

  it('handles alternate units (m/s winds, °F temps)', () => {
    const obs = parseObservation({
      properties: {
        station: 'https://api.weather.gov/stations/KJFK',
        temperature: { unitCode: 'wmoUnit:degF', value: 86 },
        windSpeed: { unitCode: 'wmoUnit:m_s-1', value: 10 },
        barometricPressure: { unitCode: 'wmoUnit:hPa', value: 1013 },
      },
    })!;
    expect(obs.temperatureF).toBe(86);
    expect(obs.temperatureC).toBeCloseTo(30, 0);
    expect(obs.windSpeedKmh).toBeCloseTo(36);
    expect(obs.windSpeedMph).toBeCloseTo(22.37, 1);
    expect(obs.pressurePa).toBe(101300);
  });

  it('returns null for malformed payloads', () => {
    expect(parseObservation(null)).toBeNull();
    expect(parseObservation({})).toBeNull();
    expect(parseObservation({ properties: null })).toBeNull();
    expect(parseObservation('nope')).toBeNull();
  });
});

// --------------------------------------------------------- daily pairing

function period(over: Partial<NwsPeriod>): NwsPeriod {
  return {
    number: 1,
    name: 'Today',
    startTime: '2026-08-02T12:00:00-05:00',
    endTime: '2026-08-02T18:00:00-05:00',
    isDaytime: true,
    temperature: 90,
    temperatureUnit: 'F',
    windSpeed: '10 mph',
    windDirection: 'S',
    icon: '',
    shortForecast: 'Sunny',
    ...over,
  };
}

describe('pairDailyPeriods', () => {
  it('pairs day + following night into hi/lo', () => {
    const days = pairDailyPeriods([
      period({ name: 'Today', isDaytime: true, temperature: 91, probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: 20 } }),
      period({ name: 'Tonight', isDaytime: false, temperature: 68 }),
      period({ name: 'Monday', isDaytime: true, temperature: 93 }),
      period({ name: 'Monday Night', isDaytime: false, temperature: 70 }),
    ]);
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({ name: 'Today', hi: 91, lo: 68, precipPct: 20 });
    expect(days[0].day?.shortForecast).toBe('Sunny');
    expect(days[1]).toMatchObject({ name: 'Monday', hi: 93, lo: 70 });
  });

  it('handles the "starts with Tonight" case (lo-only first entry)', () => {
    const days = pairDailyPeriods([
      period({ name: 'Tonight', isDaytime: false, temperature: 65 }),
      period({ name: 'Monday', isDaytime: true, temperature: 88 }),
      period({ name: 'Monday Night', isDaytime: false, temperature: 66 }),
    ]);
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({ name: 'Tonight', hi: null, lo: 65, day: null });
    expect(days[1]).toMatchObject({ name: 'Monday', hi: 88, lo: 66 });
  });

  it('converts °C periods to °F', () => {
    const days = pairDailyPeriods([
      period({ name: 'Today', temperature: 32, temperatureUnit: 'C' }),
      period({ name: 'Tonight', isDaytime: false, temperature: 20, temperatureUnit: 'C' }),
    ]);
    expect(days[0].hi).toBeCloseTo(89.6);
    expect(days[0].lo).toBeCloseTo(68);
  });

  it('null precip and trailing unmatched night are safe', () => {
    const days = pairDailyPeriods([
      period({ name: 'Today', probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: null } }),
      period({ name: 'Tomorrow', temperature: 80 }), // no night follows
    ]);
    expect(days[0].precipPct).toBeNull();
    expect(days[1]).toMatchObject({ name: 'Tomorrow', hi: 80, lo: null });
  });

  it('empty input → empty output', () => {
    expect(pairDailyPeriods([])).toEqual([]);
  });
});

describe('dayAbbrev', () => {
  it('abbreviates day names', () => {
    expect(dayAbbrev('Monday')).toBe('MON');
    expect(dayAbbrev('Monday Night')).toBe('MON');
    expect(dayAbbrev('Tonight')).toBe('TON');
    expect(dayAbbrev('Today')).toBe('TOD');
    expect(dayAbbrev('')).toBe('—');
  });
});

describe('dayLabel (v10.6 "THI" fix)', () => {
  // 2026-08-04 is a Tuesday; 2026-08-05 a Wednesday (midday UTC keeps the
  // weekday stable across test-runner timezones).
  const tuesdayFeed = () =>
    pairDailyPeriods([
      period({ name: 'This Afternoon', isDaytime: true, startTime: '2026-08-04T14:00:00Z' }),
      period({ name: 'Tonight', isDaytime: false }),
      period({ name: 'Wednesday', isDaytime: true, startTime: '2026-08-05T14:00:00Z' }),
      period({ name: 'Wednesday Night', isDaytime: false }),
    ]);

  it('first card reads TODAY even when the period is "This Afternoon" (never "THI")', () => {
    const days = tuesdayFeed();
    expect(days[0].name).toBe('This Afternoon');
    expect(dayLabel(days[0], 0)).toBe('TODAY');
  });

  it('a feed starting with tonight labels the first card TONIGHT', () => {
    const days = pairDailyPeriods([
      period({ name: 'Tonight', isDaytime: false }),
      period({ name: 'Wednesday', isDaytime: true, startTime: '2026-08-05T14:00:00Z' }),
    ]);
    expect(dayLabel(days[0], 0)).toBe('TONIGHT');
    expect(dayLabel(days[1], 1)).toBe('WED');
  });

  it('later cards use the weekday from startTime, not the NWS name', () => {
    const days = tuesdayFeed();
    expect(dayLabel(days[1], 1)).toBe('WED');
  });

  it('falls back to the name abbrev only when startTime is unusable', () => {
    const days = pairDailyPeriods([
      period({ name: 'This Afternoon', isDaytime: true, startTime: 'not-a-date' }),
      period({ name: 'Monday', isDaytime: true, startTime: 'not-a-date' }),
    ]);
    expect(dayLabel(days[1], 1)).toBe('MON');
  });
});
