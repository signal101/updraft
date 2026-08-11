import { z } from "zod";
import { createRouter, publicQuery } from "../middleware";
import type { RaobStationListResponse } from "../../contracts/raob";
import { RAOB_STATIONS } from "../../src/lib/raob-stations";
import { getLatestSounding, getRecentSoundingTimes, getSounding, haversineKm } from "./raob";
import { renderSharppySounding } from "./sharppy";

// Observed-soundings router (IEM raob.py). The orchestrator merges this into
// the main app router as `raob` — procedures are then
// `raob.raobLatest` / `raob.stations`.

export const raobRouter = createRouter({
  // Latest observed sounding for an explicit station, or the nearest
  // station (haversine, server-side over the validated station list) when
  // lat/lon are given instead.
  raobLatest: publicQuery
    .input(
      z
        .object({
          station: z
            .string()
            .regex(/^[A-Z0-9]{4}$/)
            .optional(),
          lat: z.number().min(-90).max(90).optional(),
          lon: z.number().min(-180).max(180).optional(),
        })
        .optional(),
    )
    .query(({ input }) => {
      let stationId = input?.station;
      if (!stationId) {
        if (input?.lat == null || input?.lon == null) {
          throw new Error("raobLatest requires a station id or lat/lon");
        }
        let best = Infinity;
        for (const s of RAOB_STATIONS) {
          const d = haversineKm(input.lat, input.lon, s.lat, s.lon);
          if (d < best) {
            best = d;
            stationId = s.id;
          }
        }
      }
      return getLatestSounding(stationId as string);
    }),

  // Lightweight station list for the picker.
  stations: publicQuery.query((): RaobStationListResponse => ({ stations: RAOB_STATIONS })),

  // Recent sounding times for one station: the cycles among the last 10
  // 00/12Z confirmed to have data upstream (live empty-profile probes,
  // 30-min cache). Powers the sounding-time picker.
  times: publicQuery
    .input(z.object({ station: z.string().regex(/^[A-Z0-9]{4}$/) }))
    .query(async ({ input }) => {
      const res = await getRecentSoundingTimes(input.station);
      // Background pre-render: the picker almost always opens one of the
      // two newest cycles — warm the SHARPpy PNG disk cache so the first
      // click lands a cache hit instead of a ~5 s render. Fire-and-forget;
      // renders serialize through the warm worker and any failure here is
      // irrelevant (the render route re-tries honestly on demand).
      for (const valid of res.times.slice(0, 2)) {
        void renderSharppySounding(input.station, valid).catch(() => {});
      }
      return res;
    }),

  // A specific historical 00/12Z cycle. Throws (→ tRPC 500/404) when the
  // cycle has no data — the client keeps the previous sounding instead of
  // ever showing a fabricated one.
  sounding: publicQuery
    .input(
      z.object({
        station: z.string().regex(/^[A-Z0-9]{4}$/),
        valid: z.string().min(10).max(30),
      }),
    )
    .query(({ input }) => getSounding(input.station, input.valid)),
});
