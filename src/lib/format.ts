// Time & number formatting helpers (design.md §9 honesty doctrine:
// timestamps shown in UTC + local; mono tabular numerals for data).

const pad = (n: number) => String(n).padStart(2, '0');

/** "18:53 UTC" */
export function formatUtcTime(d: Date | string | number): string {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())} UTC`;
}

/** "2025-06-14 18:53 UTC" */
export function formatUtcDateTime(d: Date | string | number): string {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())} ${formatUtcTime(dt)}`;
}

/** Local wall time, e.g. "1:53 PM" */
export function formatLocalTime(d: Date | string | number): string {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Compact relative time: "45s ago", "4m ago", "3h ago", "2d ago". Future → "in Xm". */
export function relativeTime(d: Date | string | number, now: number = Date.now()): string {
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return '—';
  let diff = Math.round((now - t) / 1000);
  const future = diff < 0;
  diff = Math.abs(diff);
  let out: string;
  if (diff < 60) out = `${diff}s`;
  else if (diff < 3600) out = `${Math.floor(diff / 60)}m`;
  else if (diff < 86400) out = `${Math.floor(diff / 3600)}h`;
  else out = `${Math.floor(diff / 86400)}d`;
  return future ? `in ${out}` : `${out} ago`;
}

/** Full relative with units for tooltips: "42 minutes ago" */
export function relativeTimeLong(d: Date | string | number, now: number = Date.now()): string {
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return 'unknown';
  let diff = Math.round((now - t) / 1000);
  const future = diff < 0;
  diff = Math.abs(diff);
  const units: Array<[number, string]> = [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];
  for (const [secs, name] of units) {
    if (diff >= secs) {
      const v = Math.floor(diff / secs);
      return `${future ? 'in ' : ''}${v} ${name}${v === 1 ? '' : 's'}${future ? '' : ' ago'}`;
    }
  }
  return 'just now';
}

/** Wind "SW 14 G 22" from degrees + speeds (mph). */
export function formatWind(deg: number | null | undefined, speedMph: number | null | undefined, gustMph?: number | null): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  if (speedMph == null) return '—';
  if (speedMph < 2) return 'CALM';
  const dir = deg == null ? '' : `${dirs[Math.round(((deg % 360) / 22.5)) % 16]} `;
  const gust = gustMph != null && gustMph > speedMph ? ` G ${Math.round(gustMph)}` : '';
  return `${dir}${Math.round(speedMph)}${gust}`;
}

/** "12.3 mph" etc from NWS strings like "14 mph" → number */
export function parseMph(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.match(/([\d.]+)/);
  return m ? parseFloat(m[1]) : null;
}

/** NWS windDirection degrees → compass abbrev */
export function degToCompass(deg: number | null | undefined): string {
  if (deg == null) return '';
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(((deg % 360) / 22.5)) % 16];
}
