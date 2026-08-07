// Level-2 product registry + palette mappers (Wave 3B) — every product the
// /api/l2 engine renders from raw NEXRAD moments, with its decode
// dependencies, unit, and value→RGBA mapper.
//
// Palette doctrine:
//  - REF   NWS-standard reflectivity stops (render.ts, Wave 3A).
//  - VEL   diverging green-inbound / red-outbound ramp (kt), near-zero dark,
//          range-folded gates painted the ICD-2620003M/P dark purple RF
//          color (77 00 7D) — raw word 1 IS the range-folded flag in
//          Message 31, so RF is fully decodable.
//  - SW    light→dark blue/violet ramp (kt); RF dark purple (ICD 2620003P).
//  - ZDR   ICD-2620003T 16-level differential-reflectivity table verbatim
//          (-4…+8 dB; below -4 dB treated as no-data); RF dark purple.
//  - CC    correlation coefficient 0.70→1.05: gray/blue low (non-meteor /
//          mixed), green→yellow→red high (uniform echoes); below 0.70
//          transparent (clutter floor).
//  - PHI   raw differential phase (deg), cyclic blue→cyan→green→yellow→red.
//  - KDP   specific differential phase (°/km) derived from PHI (kdp.ts):
//          gray negative, blue→green→yellow→red→pink positive, -2…+8.
//  - SRV   storm-relative velocity — VEL palette after subtracting the
//          azimuth-varying radial component of the storm motion (srv.ts).

import type { MomentName } from "./decoder";

export type Rgba = [number, number, number, number];

/** NWS-standard reflectivity stops [dBZ, #hex] (Wave 3A, kept verbatim). */
export const REF_STOPS: Array<[number, string]> = [
  [0, "#04e9e7"],
  [5, "#04e9e7"],
  [10, "#019ff4"],
  [15, "#0300f4"],
  [20, "#02fd02"],
  [25, "#01c501"],
  [30, "#008e00"],
  [35, "#fdf802"],
  [40, "#e5bc00"],
  [45, "#fd9500"],
  [50, "#fe0000"],
  [55, "#d40000"],
  [60, "#bc0000"],
  [65, "#f800fd"],
  [70, "#9854c6"],
  [75, "#fdfdfd"],
];

/** ICD range-folded purple (77 00 7D), shared by VEL/SW/ZDR tables. */
export const RF_RGBA: Rgba = [0x77, 0x00, 0x7d, 255];

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/** Smooth piecewise-linear stop ramp → RGBA. Below the first stop is
 * transparent; above the last stop clamps to its color. */
export function stopColor(
  stops: ReadonlyArray<readonly [number, string]>,
  v: number,
): Rgba {
  if (!Number.isFinite(v) || v < stops[0][0]) return [0, 0, 0, 0];
  const top = stops[stops.length - 1];
  if (v >= top[0]) {
    const [r, g, b] = hexToRgb(top[1]);
    return [r, g, b, 255];
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const [d0, c0] = stops[i];
    const [d1, c1] = stops[i + 1];
    if (v >= d0 && v <= d1) {
      const t = d1 === d0 ? 0 : (v - d0) / (d1 - d0);
      const [r0, g0, b0] = hexToRgb(c0);
      const [r1, g1, b1] = hexToRgb(c1);
      return [
        Math.round(r0 + (r1 - r0) * t),
        Math.round(g0 + (g1 - g0) * t),
        Math.round(b0 + (b1 - b0) * t),
        255,
      ];
    }
  }
  return [0, 0, 0, 0];
}

// ------------------------------------------------------------ palette stops

/** Velocity (kt): green inbound (toward radar, negative), red outbound,
 * near-zero near-black. Fine granularity comes from interpolation — the
 * super-res VEL moment resolves ~0.5 kt. */
export const VEL_STOPS: ReadonlyArray<readonly [number, string]> = [
  [-90, "#7fff7f"],
  [-70, "#00e400"],
  [-50, "#00b400"],
  [-30, "#008400"],
  [-15, "#005c00"],
  [-4, "#0a200a"],
  [0, "#101010"],
  [4, "#200a0a"],
  [15, "#5c0000"],
  [30, "#840000"],
  [50, "#b40000"],
  [70, "#e40000"],
  [90, "#ff7f7f"],
];

/** Spectrum width (kt): light blue → deep violet, 0…32+ kt. */
export const SW_STOPS: ReadonlyArray<readonly [number, string]> = [
  [0, "#dfe9ff"],
  [4, "#b9cdfb"],
  [8, "#8aa8f0"],
  [12, "#5f83e0"],
  [16, "#3f5fc4"],
  [20, "#2f3f9a"],
  [24, "#332a80"],
  [28, "#331c66"],
  [32, "#2a104a"],
];

/** Differential reflectivity (dB) — ICD-2620003T recommended 16-level table
 * (verbatim RGB levels; -4 dB floor, white ≥6 dB). */
export const ZDR_STOPS: ReadonlyArray<readonly [number, string]> = [
  [-4.0, "#404040"],
  [-2.0, "#9c9c9c"],
  [-0.5, "#c9c9c9"],
  [0.0, "#8c78b4"],
  [0.25, "#000098"],
  [0.5, "#2398d3"],
  [1.0, "#44ffd2"],
  [1.5, "#57db56"],
  [2.0, "#ffff60"],
  [2.5, "#ff9045"],
  [3.0, "#da0000"],
  [4.0, "#ae0000"],
  [5.0, "#f782be"],
  [6.0, "#ffffff"],
];

/** Correlation coefficient — NWS-style CC ramp over the meaningful
 * 0.70…1.05 window: gray/blue (non-meteorological, clutter, debris) → green
 * → yellow → red (uniform rain/snow). Below 0.70 is transparent. */
export const CC_STOPS: ReadonlyArray<readonly [number, string]> = [
  [0.7, "#9c9c9c"],
  [0.78, "#5a5ad2"],
  [0.85, "#00b3b3"],
  [0.9, "#00bb00"],
  [0.94, "#7fd400"],
  [0.97, "#ffff00"],
  [1.0, "#ff7f00"],
  [1.02, "#ff0000"],
  [1.05, "#ae0000"],
];

/** Raw differential phase (deg) — cyclic ramp over 0…360. */
export const PHI_STOPS: ReadonlyArray<readonly [number, string]> = [
  [0, "#320096"],
  [60, "#0000ff"],
  [120, "#00c8ff"],
  [180, "#00c800"],
  [240, "#ffff00"],
  [300, "#ff7f00"],
  [360, "#ff0000"],
];

/** Specific differential phase (°/km) — gray negatives, blue → green →
 * yellow → red → pink positives over the operational -2…+8 window. */
export const KDP_STOPS: ReadonlyArray<readonly [number, string]> = [
  [-2.0, "#767676"],
  [-1.0, "#b4b4b4"],
  [-0.5, "#00e0ff"],
  [0.0, "#0080ff"],
  [0.5, "#00ff90"],
  [1.0, "#00bb00"],
  [2.0, "#ffff00"],
  [3.0, "#ffcf00"],
  [4.0, "#ff8700"],
  [5.0, "#ff0000"],
  [6.0, "#ae0000"],
  [8.0, "#f782be"],
];

/** dBZ → RGBA (NWS reflectivity ramp); < 0 dBZ transparent, clamps at 75.
 *
 * v14 Wave 5 — clear-air taper: in clear-air VCPs (31/32/35) the 0–15 dBZ
 * bins are dust/insects/boundaries, and painting them at full opacity made
 * every quiet site a solid cyan/blue donut — "the blue ring" next to
 * industry viewers (RadarScope/GRA/WeatherFront), which all de-emphasize
 * those exact bins. Hues are unchanged; alpha tapers quadratically from
 * REF_ALPHA_LO (invisible) to REF_ALPHA_HI (fully opaque) so sub-
 * meteorological clutter reads as a faint wash while real echoes pop. */
const REF_ALPHA_LO = 8;
const REF_ALPHA_HI = 20;
export const refColor = (dbz: number): Rgba => {
  const c = stopColor(REF_STOPS, dbz);
  if (c[3] === 0 || dbz >= REF_ALPHA_HI) return c;
  const t = Math.max(0, (dbz - REF_ALPHA_LO) / (REF_ALPHA_HI - REF_ALPHA_LO));
  return [c[0], c[1], c[2], Math.round(255 * t * t)];
};

export const velColor = (kt: number): Rgba => stopColor(VEL_STOPS, kt);
export const swColor = (kt: number): Rgba => stopColor(SW_STOPS, kt);
export const zdrColor = (db: number): Rgba => stopColor(ZDR_STOPS, db);
export const ccColor = (rho: number): Rgba => stopColor(CC_STOPS, rho);
export const phiColor = (deg: number): Rgba => stopColor(PHI_STOPS, deg);
export const kdpColor = (degKm: number): Rgba => stopColor(KDP_STOPS, degKm);

// -------------------------------------------------------------- registry

export const L2_PRODUCT_IDS = ["ref", "vel", "srv", "sw", "zdr", "cc", "kdp", "phi"] as const;
export type L2ProductId = (typeof L2_PRODUCT_IDS)[number];

export interface L2ProductSpec {
  id: L2ProductId;
  /** Moments that must be decoded for this product (KDP also needs REF for
   * the adaptive fit-window choice; SRV needs VEL + a storm motion). */
  moments: readonly MomentName[];
  /** Moment the renderer reads directly (null → derived product). */
  sourceMoment: MomentName | null;
  color: (v: number) => Rgba;
  /** Paint raw word 1 (range-folded) with RF purple instead of nodata. */
  rf: boolean;
  unit: string;
}

export const L2_PRODUCTS: Record<L2ProductId, L2ProductSpec> = {
  ref: { id: "ref", moments: ["REF"], sourceMoment: "REF", color: refColor, rf: false, unit: "dBZ" },
  vel: { id: "vel", moments: ["VEL"], sourceMoment: "VEL", color: velColor, rf: true, unit: "kt" },
  srv: { id: "srv", moments: ["VEL"], sourceMoment: null, color: velColor, rf: true, unit: "kt" },
  sw: { id: "sw", moments: ["SW"], sourceMoment: "SW", color: swColor, rf: true, unit: "kt" },
  zdr: { id: "zdr", moments: ["ZDR"], sourceMoment: "ZDR", color: zdrColor, rf: true, unit: "dB" },
  cc: { id: "cc", moments: ["RHO"], sourceMoment: "RHO", color: ccColor, rf: false, unit: "" },
  kdp: { id: "kdp", moments: ["PHI", "REF", "RHO"], sourceMoment: null, color: kdpColor, rf: false, unit: "°/km" },
  phi: { id: "phi", moments: ["PHI"], sourceMoment: "PHI", color: phiColor, rf: false, unit: "°" },
};

export function isL2Product(id: string): id is L2ProductId {
  return (L2_PRODUCT_IDS as readonly string[]).includes(id);
}
