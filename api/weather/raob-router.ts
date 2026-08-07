import { z } from "zod";
import { createRouter, publicQuery } from "../middleware";
import type { RaobStationListResponse } from "../../contracts/raob";
import { RAOB_STATIONS } from "../../src/lib/raob-stations";
import { getLatestSounding, haversineKm } from "./raob";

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
});
