import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router";
import { registerModelRoutes } from "./weather/models-router";
import { registerLsrRoutes } from "./weather/lsr";
import { registerNexradRoutes } from "./weather/nexrad";
import { registerSatRoutes } from "./weather/sat";
import { ensureSharppyStackStaged, registerSharppyRoutes } from "./weather/sharppy";
import { createTileProxy, registerTileRoutes, startRidgeWarmer } from "./weather/tiles";
import { createFrameProxy, registerFrameRoutes, startFrameWarmer } from "./weather/frames";
import { getNadocastImage, validateImageParams } from "./weather/nadocast";
import { getProductText, validateProductTextUrl } from "./weather/producttext";
import { registerL2Routes } from "./l2/routes";
import { createContext } from "./context";
import { env } from "./lib/env";

const app = new Hono<{ Bindings: HttpBindings }>();

app.use(bodyLimit({ maxSize: 50 * 1024 * 1024 }));
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});
// Model-preview PNG proxy (plain GETs for MapLibre image sources) — must be
// registered before the /api/* 404 catch-all below.
registerModelRoutes(app);
// IEM LSR GeoJSON proxy (plain GET for direct consumers) — also before the
// /api/* 404 catch-all.
registerLsrRoutes(app);
// IEM NEXRAD network GeoJSON proxy (plain GET) — also before the catch-all.
registerNexradRoutes(app);
// RealEarth satellite times proxy (plain GET) — also before the catch-all.
registerSatRoutes(app);
// SHARPpy observed-sounding PNG renderer (plain GET for <img> tags) — same.
registerSharppyRoutes(app);
// Two-tier cached radar/satellite/GLM tile proxy (plain GET PNG) — same.
// ONE shared proxy instance so the background ridge warmer (production
// block below) heats the exact cache the routes serve from.
const tileProxy = createTileProxy();
registerTileRoutes(app, tileProxy);
// v14 Wave 6: frame-based national mosaic — 10 offsets × 15 CONUS regions
// of complete 1024 px WMS frames, bucket-keyed cache. ONE shared proxy so
// the background warmer heats the exact cache the route serves from.
const frameProxy = createFrameProxy();
registerFrameRoutes(app, frameProxy);

// NADOCAST product PNGs (v14 Wave 7) — upstream is HTTP-only with no CORS,
// so this proxy is the ONLY way the viewer can show them. PNGs are immutable
// once published → 1-hour cache is honest. 400 invalid params / 404 not
// published for this run / 502 upstream down.
app.get("/api/nadocast/img", async (c) => {
  const params = validateImageParams({
    date: c.req.query("date"),
    run: c.req.query("run"),
    model: c.req.query("model"),
    field: c.req.query("field"),
    win: c.req.query("win"),
  });
  if (!params) return c.json({ error: "nadocast params not allowed" }, 400);
  const out = await getNadocastImage(params);
  if (out.status !== 200 || !out.body) {
    return c.json({ error: out.status === 404 ? "product not published for this run" : "nadocast upstream unavailable" }, out.status === 404 ? 404 : 502);
  }
  return new Response(out.body, {
    status: 200,
    headers: {
      "content-type": out.contentType ?? "image/png",
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
      "x-updraft-cache": out.cache ?? "miss",
    },
  });
});
// Product-text fallback (v14 Wave 7): the viewer fetches SPC/IEM pages
// directly from the browser (ACAO:*), but browsers that cannot reach the
// source still deserve the real text — same extraction rules server-side,
// strict host allowlist, 30-min cache (products are immutable once issued).
// 400 disallowed URL / 404 gone / 502 upstream or parse failure.
app.get("/api/product-text", async (c) => {
  const url = validateProductTextUrl(c.req.query("url"));
  if (!url) return c.json({ error: "url not allowed" }, 400);
  const out = await getProductText(url);
  return c.json(out.payload, out.httpStatus as 200, {
    "cache-control": out.httpStatus === 200 ? "public, max-age=1800" : "no-store",
    "x-updraft-cache": out.cache,
  });
});
// Updraft's own Level-2 rendering engine (raw NEXRAD volumes → PNG tiles,
// plain GET + status JSON) — also before the catch-all.
registerL2Routes(app);
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

export default app;

if (env.isProduction) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite");
  serveStaticFiles(app);
  // v14 Wave 4: keep the latest national mosaic frames hot through the
  // shared tile cache — first-visit users must never pay cold IEM latency
  // (measured 2.9–3.9 s/tile) across a 16-tile burst.
  startRidgeWarmer(tileProxy);
  // v14 Wave 6: keep the current bucket's 150 national-radar frames hot —
  // first-visit users must never pay the 2–10 s cold WMS render per region.
  startFrameWarmer(frameProxy);
  // SHARPpy: fire-and-forget staging of the vendored python stack off the
  // (flaky) FUSE mount onto local disk. Never blocks boot; the first sharppy
  // request piggybacks on the same memoized in-flight copy.
  void ensureSharppyStackStaged().catch(() => {});

  const port = parseInt(process.env.PORT || "3000");
  serve({ fetch: app.fetch, port }, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}
