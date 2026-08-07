import { z } from "zod";
import { createRouter, publicQuery } from "../middleware";
import { ALERT_EVENTS, OUTLOOK_TYPES, type SourceId, type WeatherHealth } from "../../contracts/weather";
import { SOURCE_CONFIGS, upstream } from "./upstream";
import { PROBSEVERE_INDEX_URL, getProbSevere } from "./probsevere";
import { NWS_ALERTS_URL, getAlerts, getWarnings } from "./nws";
import { joinUgcZones } from "./ugc";
import { getSpcMcd } from "./spcmcd";
import { getSps } from "./sps";
import { discoverLatestRun } from "./nadocast";
import { getLsr } from "./lsr";
import { SPC_WATCHES_RSS_URL, getSpcOutlook, getSpcWatches, outlookUrl } from "./spc";
import { getWatchGeometry } from "./spcwatch";
import { getNexradNetwork } from "./nexrad";

// Canonical liveness URLs per source (lightweight endpoints).
const PROBE_URLS: Record<SourceId, string> = {
  probsevere: PROBSEVERE_INDEX_URL,
  "nws-alerts": NWS_ALERTS_URL,
  "spc-outlook": outlookUrl("cat"),
  "spc-watch": SPC_WATCHES_RSS_URL,
};

// Never let health hang on a slow upstream: cap the probe round.
const PROBE_ROUND_CAP_MS = 10_000;

export const weatherRouter = createRouter({
  // Actively probe sources whose stats are missing or older than one cadence,
  // so health reflects real upstream liveness — not just recent user traffic.
  health: publicQuery.query(async (): Promise<WeatherHealth> => {
    const probes = Object.values(SOURCE_CONFIGS)
      .filter((cfg) => upstream.needsProbe(cfg))
      .map((cfg) => upstream.probe(cfg, PROBE_URLS[cfg.id]));
    if (probes.length > 0) {
      await Promise.race([
        Promise.all(probes),
        new Promise((resolve) => setTimeout(resolve, PROBE_ROUND_CAP_MS)),
      ]);
    }
    return { serverTime: new Date().toISOString(), sources: upstream.health() };
  }),

  probSevere: publicQuery.query(() => getProbSevere()),

  alerts: publicQuery
    .input(
      z
        .object({
          event: z.enum(ALERT_EVENTS).optional(),
          lat: z.number().min(-90).max(90).optional(),
          lon: z.number().min(-180).max(180).optional(),
        })
        .optional(),
    )
    .query(({ input }) =>
      getAlerts(
        input?.event,
        input?.lat != null && input?.lon != null ? { lat: input.lat, lon: input.lon } : undefined,
      ),
    ),

  spcOutlook: publicQuery
    .input(z.object({ day: z.union([z.literal(1), z.literal(2), z.literal(3)]), type: z.enum(OUTLOOK_TYPES) }))
    .query(({ input }) => {
      // Day 3 publishes categorical + a single combined prob product only.
      if (input.day === 3 && input.type !== "cat") {
        throw new Error("SPC day-3 outlooks provide categorical (and combined prob) only");
      }
      return getSpcOutlook(input.type, input.day);
    }),

  spcWatches: publicQuery.query(() => getSpcWatches()),

  // Watch parallelogram geometry (SPC ActiveWW.kmz) — the map's watch layer.
  spcWatchGeometry: publicQuery.query(() => getWatchGeometry()),

  // Curated national warnings (WARNING_EVENTS) with geometry:null zone-based
  // entries joined to IEM UGC zone polygons. The join is best-effort: on IEM
  // failure the raw warning list is still returned (geometry stays null).
  warnings: publicQuery.query(async () => {
    const res = await getWarnings();
    const features = await joinUgcZones(res.features);
    return {
      fetchedAt: res.fetchedAt,
      stale: res.stale,
      features,
      zoneJoined: features.filter((f) => f.properties?.zoneJoined === true).length,
    };
  }),

  // SPC Mesoscale Discussions (IEM spc_mcd proxy). Empty FC = valid state.
  spcMcd: publicQuery.query(() => getSpcMcd()),

  // Special Weather Statements (IEM sps.geojson, v14 Wave 7). Empty FC =
  // valid state; polygons carry href→full text + hail/wind attributes.
  sps: publicQuery.query(() => getSps()),

  // NADOCAST latest-run manifest (data.nadocast.com listing scrape, 30-min
  // cache). null = archive unreachable → the viewer says so honestly.
  nadocastLatest: publicQuery.query(() => discoverLatestRun()),

  // IEM Local Storm Reports, past 24 h (10-min cache, last-good + stale).
  lsr: publicQuery.query(() => getLsr()),

  // IEM NEXRAD site network (24-h cache — the registry changes rarely).
  nexradSites: publicQuery.query(() => getNexradNetwork()),
});
