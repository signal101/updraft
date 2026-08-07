// Alert card models (v14 Wave 7) — PURE mappers from map hits to the
// WeatherFront-style compact cards that float on the map. The design
// contract from the user's reference screenshots:
//   - colored product title (SVR amber, TOR red, watch/MCD red, SPS tan…)
//   - "Expires: Aug 6, 3:00 PM (28m)" with a live countdown
//   - the structured hazard rows NWS actually ships (Wind: 60 MPH - Radar
//     indicated; Hail: 1.00" - Radar indicated) from alert `parameters`
//   - an ⓘ button opening the FULL product text (never a generic explainer)
//   - pagination when a warning sits on top of a watch + an MCD + an outlook
// NO teaching-hook paragraphs here — the generic explainers were removed
// from default views at the user's direction; one-line `hint` survives only
// as a hover tooltip.

import type { Geometry } from 'geojson';
import type { MapHit, MapHitKind } from '@/components/live/LiveMap';
import { SPC_CAT_COLORS } from './map-utils';

export interface AlertCardField {
  label: string;
  value: string;
}

/** What the ⓘ button opens. `inline` = the text is already in the feature
 * properties (NWS alerts carry full description+instruction). `fetch` =
 * pull the real product text from a CORS-open official source (verified
 * 2026-08-07: all of spc.noaa.gov and the IEM JSON APIs send ACAO:*) and
 * extract the <pre> body client-side; the viewer shows an honest
 * loading/unavailable state. */
export type ProductViewerSpec =
  | { type: 'inline'; title: string; text: string; instruction?: string; graphicUrl?: string; sourceUrl?: string }
  | { type: 'fetch'; title: string; url: string; graphicUrl?: string; sourceUrl?: string };

export interface AlertCardModel {
  /** Stable identity (dedup across tiles + pagination state). */
  id: string;
  kind: MapHitKind | 'sps';
  color: string;
  title: string;
  subtitle?: string;
  expiresAtMs?: number;
  fields: AlertCardField[];
  viewer?: ProductViewerSpec;
  /** One-line hover tooltip (the ONLY surviving explainer). */
  hint?: string;
  geometry: Geometry | null;
  /** Raw properties, for the selection highlight + fit-to-bounds. */
  properties: Record<string, unknown>;
}

// ------------------------------------------------------------------ colors

/** Per-event card accent colors (WeatherFront-style semantics on our dark
 * palette): tornado red, severe amber, flood green, marine cyan, SPS tan. */
export function alertEventColor(event: string): string {
  const e = event.toLowerCase();
  if (e.includes('tornado')) return '#FF453A';
  if (e.includes('flash flood')) return '#30D158';
  if (e.includes('special marine')) return '#64D2FF';
  if (e.includes('special weather')) return '#D8C89A';
  if (e.includes('snow squall')) return '#B8E1FF';
  if (e.includes('extreme wind') || e.includes('dust storm')) return '#FF9F0A';
  return '#FFD60A'; // severe thunderstorm + default warning amber
}

const WATCH_COLOR = '#FF6961';
const MCD_COLOR = '#FF6961';
export const SPS_COLOR = '#D8C89A';

// ------------------------------------------------------------------ helpers

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Aug 6, 3:00 PM" in the viewer's LOCAL timezone (WeatherFront style). */
export function formatLocalShort(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const ampm = h < 12 ? 'AM' : 'PM';
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${h12}:${min} ${ampm}`;
}

/** First element of an NWS `parameters` array value, stringified. */
function param(parameters: Record<string, unknown> | null, key: string): string | null {
  if (!parameters) return null;
  const v = parameters[key];
  if (Array.isArray(v) && v.length > 0 && v[0] != null && String(v[0]) !== '') return String(v[0]);
  if (typeof v === 'string' && v !== '') return v;
  return null;
}

/** "RADAR INDICATED" → "Radar indicated" (sentence case, WeatherFront style). */
function titleCaseTag(s: string): string {
  const lower = s.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function parseMs(v: unknown): number | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? undefined : ms;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** NWS CAP `parameters` object from a passthrough alert feature. */
function parametersOf(p: Record<string, unknown>): Record<string, unknown> | null {
  const params = p.parameters;
  return params && typeof params === 'object' && !Array.isArray(params)
    ? (params as Record<string, unknown>)
    : null;
}

/** SPC categorical risk → "n/5" scale label. */
const CAT_SCALE: Record<string, string> = {
  MRGL: '1/5',
  SLGT: '2/5',
  ENH: '3/5',
  MDT: '4/5',
  HIGH: '5/5',
};

// ------------------------------------------------------------------ mappers

const KNOWN_PARAM_KEYS = [
  'maxWindGust',
  'windThreat',
  'maxHailSize',
  'hailThreat',
  'tornadoDetection',
  'possibleTornado',
  'thunderstormDamageThreat',
];

/** Accepts either a full alert feature (parameters nested under `parameters`)
 * or the raw NWS parameters object itself. */
function paramsFrom(p: Record<string, unknown>): Record<string, unknown> | null {
  const nested = parametersOf(p);
  if (nested) return nested;
  return KNOWN_PARAM_KEYS.some((k) => k in p) ? p : null;
}

/** Tornado/Wind/Hail rows from NWS alert parameters (the rows that make the
 * card useful at a glance: "Wind: 60 MPH - Radar indicated"). Tornado leads —
 * it is the row a user scans for first. */
export function nwsHazardFields(p: Record<string, unknown>): AlertCardField[] {
  const params = paramsFrom(p);
  const out: AlertCardField[] = [];
  const tor = param(params, 'tornadoDetection');
  if (tor) out.push({ label: 'Tornado', value: titleCaseTag(tor) });
  const possible = param(params, 'possibleTornado');
  if (possible && possible.toUpperCase() !== 'NONE') {
    out.push({ label: 'Tornado', value: 'Possible' });
  }
  const wind = param(params, 'maxWindGust');
  if (wind) {
    const src = param(params, 'windThreat');
    out.push({ label: 'Wind', value: `${wind}${src ? ` - ${titleCaseTag(src)}` : ''}` });
  }
  const hail = param(params, 'maxHailSize');
  if (hail) {
    const src = param(params, 'hailThreat');
    out.push({ label: 'Hail', value: `${hail}"${src ? ` - ${titleCaseTag(src)}` : ''}` });
  }
  const threat = param(params, 'thunderstormDamageThreat');
  if (threat && threat.toUpperCase() !== 'BASIC') {
    out.push({ label: 'Damage threat', value: titleCaseTag(threat) });
  }
  return out;
}

/** NWS warning / any CAP alert feature → card (full text already inline). */
function nwsAlertCard(hit: MapHit, kind: AlertCardModel['kind']): AlertCardModel {
  const p = hit.properties;
  const event = String(p.event ?? 'Alert');
  const office = typeof p.senderName === 'string' && p.senderName ? p.senderName : null;
  const description = typeof p.description === 'string' ? p.description : '';
  const instruction = typeof p.instruction === 'string' ? p.instruction : undefined;
  return {
    id: `nws:${String(p.id ?? `${event}:${String(p.effective ?? '')}`)}`,
    kind,
    color: alertEventColor(event),
    title: event,
    subtitle: office ?? undefined,
    expiresAtMs: parseMs(p.expires),
    fields: nwsHazardFields(p),
    viewer: description
      ? {
          type: 'inline',
          title: event,
          text: description,
          instruction,
          sourceUrl: typeof p['@id'] === 'string' ? (p['@id'] as string) : undefined,
        }
      : undefined,
    geometry: hit.geometry,
    properties: p,
  };
}

/** SPC watch parallelogram (ActiveWW.kmz feed) → card. Properties verified
 * against api/weather/spcwatch.ts: event, wwnum, expires, url. Full text +
 * overview graphic come straight from spc.noaa.gov (CORS-open). */
function watchCard(hit: MapHit): AlertCardModel {
  const p = hit.properties;
  const event = String(p.event ?? 'Watch');
  const ww = num(p.wwnum);
  const pad4 = ww != null ? String(ww).padStart(4, '0') : null;
  const pageUrl = typeof p.url === 'string' && p.url ? p.url : null;
  return {
    id: `watch:${ww ?? event}`,
    kind: 'watch',
    color: WATCH_COLOR,
    title: ww != null ? `${event} ${ww}` : event,
    subtitle: ww != null ? `WW ${ww}` : undefined,
    expiresAtMs: parseMs(p.expires),
    fields: [],
    viewer:
      ww != null
        ? {
            type: 'fetch',
            title: `${event} ${ww}`,
            url: `https://www.spc.noaa.gov/products/watch/ww${pad4}.html`,
            graphicUrl: `https://www.spc.noaa.gov/products/watch/ww${pad4}_overview.gif`,
            sourceUrl: pageUrl ?? undefined,
          }
        : undefined,
    geometry: hit.geometry,
    properties: p,
  };
}

/** IEM spc_mcd.geojson feature → card (SPC full text + graphic, CORS-open). */
function mcdCard(hit: MapHit): AlertCardModel {
  const p = hit.properties;
  const n = num(p.num ?? p.NUM ?? p.discussion_num ?? p.number);
  const concerning = [p.concerning, p.CONCERNING, p.watch]
    .map((v) => (typeof v === 'string' && v.trim() ? v.trim() : null))
    .find((v) => v != null);
  const wc = num(p.watch_confidence ?? p.watchProbability ?? p.watch_probability);
  const fields: AlertCardField[] = [];
  if (concerning) fields.push({ label: 'Concerning', value: concerning });
  if (wc != null && wc > 0) fields.push({ label: 'Watch probability', value: `${Math.round(wc)}%` });
  const pad4 = n != null ? String(n).padStart(4, '0') : null;
  return {
    id: `mcd:${n ?? 'unknown'}`,
    kind: 'mcd',
    color: MCD_COLOR,
    title: n != null ? `Mesoscale Discussion ${n}` : 'Mesoscale Discussion',
    subtitle: n != null ? `MD ${n}` : undefined,
    expiresAtMs: parseMs(p.expire ?? p.expires ?? p.EXPIRE ?? p.valid ?? p.valid_end ?? p.end ?? p.expires_utc),
    fields,
    viewer:
      n != null
        ? {
            type: 'fetch',
            title: `Mesoscale Discussion ${n}`,
            url: `https://www.spc.noaa.gov/products/md/md${pad4}.html`,
            graphicUrl: `https://www.spc.noaa.gov/products/md/mcd${pad4}.png`,
            sourceUrl: `https://www.spc.noaa.gov/products/md/md${pad4}.html`,
          }
        : undefined,
    geometry: hit.geometry,
    properties: p,
  };
}

/** SPC outlook contour → card. `day` is the panel's active outlook day (the
 * layers only ever render one day at a time). Categorical contours always
 * card; probabilistic contours only card when they carry a label (a bare
 * prob fill with no attributes adds nothing to the stack). The ⓘ viewer
 * fetches the real dayN outlook text from SPC; product-text resolves the
 * per-issue graphic PNG from the text's "Valid …HHMMZ" line (graphics moved
 * GIF→PNG on 2026-03-03). */
function outlookCard(hit: MapHit, day: 1 | 2 | 3): AlertCardModel | null {
  const p = hit.properties;
  const kindNames: Record<string, string> = {
    'outlook-cat': 'Convective Outlook',
    'outlook-torn': 'Tornado Probability',
    'outlook-hail': 'Hail Probability',
    'outlook-wind': 'Wind Probability',
  };
  const label = [p.LABEL, p.LABEL2, p.label]
    .map((v) => (typeof v === 'string' && v.trim() ? v.trim() : null))
    .find((v) => v != null);
  const isCat = hit.kind === 'outlook-cat';
  if (!isCat && !label) return null;
  const color = isCat && label ? (SPC_CAT_COLORS[label.toUpperCase()] ?? '#9DB2C9') : '#9DB2C9';
  const label2 = typeof p.LABEL2 === 'string' && p.LABEL2.trim() ? p.LABEL2.trim() : null;
  const scale = label ? CAT_SCALE[label.toUpperCase()] : undefined;
  const subtitle = isCat
    ? label2
      ? `${label2}${scale ? ` (${scale})` : ''}`
      : (label ?? undefined)
    : (label ?? undefined);
  const fields: AlertCardField[] = [];
  if (label) fields.push({ label: isCat ? 'Risk' : 'Probability', value: label });
  return {
    id: `outlook:${hit.kind}:${day}:${label ?? ''}:${String(p.DN ?? '')}`,
    kind: hit.kind,
    color,
    title: `Day ${day} ${kindNames[hit.kind] ?? 'Outlook'}`,
    subtitle,
    fields,
    viewer: {
      type: 'fetch',
      title: `Day ${day} Convective Outlook`,
      url: `https://www.spc.noaa.gov/products/outlook/day${day}otlk.html`,
      sourceUrl: `https://www.spc.noaa.gov/products/outlook/day${day}otlk.html`,
    },
    geometry: hit.geometry,
    properties: p,
  };
}

/** IEM sps.geojson feature → card. Special Weather Statements carry
 * max_wind_gust / max_hail_size attributes and an `href` to the full text
 * (IEM nwstext API, CORS-open). */
export function spsCard(
  properties: Record<string, unknown>,
  geometry: Geometry | null = null,
): AlertCardModel {
  const wfo = [properties.wfo, properties.WFO]
    .map((v) => (typeof v === 'string' && v.trim() ? v.trim() : null))
    .find((v) => v != null);
  const href = typeof properties.href === 'string' && properties.href ? properties.href : null;
  const fields: AlertCardField[] = [];
  const wind = [properties.max_wind_gust]
    .map((v) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? `${v} MPH` : null))
    .find((v) => v != null);
  if (wind) fields.push({ label: 'Wind', value: wind });
  const hailRaw = properties.max_hail_size;
  const hail =
    typeof hailRaw === 'string' && hailRaw.trim()
      ? hailRaw.trim()
      : typeof hailRaw === 'number' && Number.isFinite(hailRaw)
        ? String(hailRaw)
        : null;
  if (hail) fields.push({ label: 'Hail', value: hail.endsWith('"') ? hail : `${hail}"` });
  return {
    id: `sps:${href ?? `${wfo ?? ''}:${String(properties.issue ?? '')}`}`,
    kind: 'sps',
    color: SPS_COLOR,
    title: 'Special Weather Statement',
    subtitle: wfo ? `NWS ${wfo}` : undefined,
    expiresAtMs: parseMs(properties.expire ?? properties.expires),
    fields,
    viewer: href
      ? {
          type: 'fetch',
          title: 'Special Weather Statement',
          url: href,
          sourceUrl: href,
        }
      : undefined,
    geometry,
    properties,
  };
}

/** ProbSevere storm object → card (rich rows from the existing readout). */
function probSevereCard(hit: MapHit): AlertCardModel {
  const p = hit.properties;
  const rows: Array<[string, unknown]> = [
    ['P(TOR)', p.ProbTor],
    ['P(SEVERE)', p.ProbSevere],
    ['P(HAIL)', p.ProbHail],
    ['P(WIND)', p.ProbWind],
    ['MESH (in)', p.MESH],
    ['MLCAPE (J/kg)', p.MLCAPE],
    ['SRH01 (m²/s²)', p.SRH01],
  ];
  const fields = rows
    .filter(([, v]) => v != null && String(v) !== 'N/A' && String(v) !== '')
    .map(([k, v]) => ({ label: k, value: String(v) }));
  return {
    id: `ps:${String(p.ID ?? p.id ?? '?')}`,
    kind: 'probsevere',
    color: '#F2A93B',
    title: 'ProbSevere storm object',
    fields,
    hint: 'Experimental NWS object-level guidance: model probabilities that this storm produces tornado/severe hail/wind in the next 60 min.',
    geometry: hit.geometry,
    properties: p,
  };
}

/** IEM local storm report → card. */
function lsrCard(hit: MapHit): AlertCardModel {
  const p = hit.properties;
  const typetext = String(p.typetext ?? p.type ?? 'Storm report');
  const mag = p.magf ?? p.magnitude;
  const unit = typeof p.unit === 'string' ? p.unit : '';
  const place = [p.city, p.county, p.state]
    .filter((x) => x != null && String(x) !== '')
    .map(String)
    .join(', ');
  const fields: AlertCardField[] = [];
  if (mag != null && String(mag) !== '') fields.push({ label: 'Magnitude', value: `${mag}${unit ? ` ${unit}` : ''}` });
  if (place) fields.push({ label: 'Location', value: place });
  if (typeof p.source === 'string') fields.push({ label: 'Source', value: p.source });
  if (typeof p.remark === 'string' && p.remark) fields.push({ label: 'Remark', value: p.remark });
  return {
    id: `lsr:${String(p.valid ?? '')}:${place}:${typetext}`,
    kind: 'lsr',
    color: '#8FD3FF',
    title: typetext,
    subtitle: typeof p.valid === 'string' && !Number.isNaN(Date.parse(p.valid)) ? formatLocalShort(Date.parse(p.valid)) : undefined,
    fields,
    hint: 'Local storm report relayed by an NWS office (IEM mirror).',
    geometry: hit.geometry,
    properties: p,
  };
}

// ------------------------------------------------------------------ public

/** One MapHit → one card (null when the hit carries nothing worth a card).
 * `outlookDay` only matters for outlook contours. */
export function alertCardForHit(hit: MapHit, outlookDay: 1 | 2 | 3 = 1): AlertCardModel | null {
  switch (hit.kind) {
    case 'warning':
      return nwsAlertCard(hit, 'warning');
    case 'sps':
      return spsCard(hit.properties, hit.geometry);
    case 'watch':
      return watchCard(hit);
    case 'mcd':
      return mcdCard(hit);
    case 'outlook-cat':
    case 'outlook-torn':
    case 'outlook-hail':
    case 'outlook-wind':
      return outlookCard(hit, outlookDay);
    case 'probsevere':
      return probSevereCard(hit);
    case 'lsr':
      return lsrCard(hit);
    default:
      return null;
  }
}

/** Card-stack order — most decision-critical product first, matching how
 * WeatherFront stacks overlapping products: warnings on top, then SPS, the
 * watch, its MCD, object guidance, and the broad outlook underneath. */
const KIND_PRIORITY: Record<string, number> = {
  warning: 0,
  sps: 1,
  watch: 2,
  mcd: 3,
  probsevere: 4,
  'outlook-cat': 5,
  'outlook-torn': 6,
  'outlook-hail': 7,
  'outlook-wind': 8,
  lsr: 9,
};

/** MapHits → deduped, priority-ordered card stack (tile-boundary duplicates
 * collapse on id; the first card is the one shown without pagination). */
export function alertCardsForHits(hits: readonly MapHit[], outlookDay: 1 | 2 | 3 = 1): AlertCardModel[] {
  const seen = new Set<string>();
  const out: AlertCardModel[] = [];
  for (const hit of hits) {
    const card = alertCardForHit(hit, outlookDay);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    out.push(card);
  }
  out.sort((a, b) => (KIND_PRIORITY[a.kind] ?? 20) - (KIND_PRIORITY[b.kind] ?? 20));
  return out;
}
