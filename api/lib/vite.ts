import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { compress } from "hono/compress";
import fs from "fs";
import path from "path";

type App = Hono<{ Bindings: HttpBindings }>;

export function serveStaticFiles(app: App) {
  const distPath = path.resolve(import.meta.dirname, "../dist/public");

  // gzip/deflate everything text (JS/CSS/HTML/JSON/GeoJSON/SVG). Without this
  // the ~800 KB main bundle ships uncompressed.
  app.use("*", compress());

  // Hashed build assets are immutable; other statics revalidate quickly.
  app.use("*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/assets/")) {
      c.header("Cache-Control", "public, max-age=31536000, immutable");
    } else if (/^\/(img|learn)\//.test(c.req.path)) {
      c.header("Cache-Control", "public, max-age=3600");
    }
  });

  // sw.js must revalidate at the edge: serveStatic's default
  // `Cache-Control: public, max-age=14400` let Cloudflare edge-cache the
  // worker for 4 HOURS (cf-cache-status HIT on /sw.js, observed during the
  // v13 outage), delaying every service-worker fix by hours. no-cache =
  // revalidate every fetch; the registered ?v=N token (src/lib/sw-rules.ts)
  // cache-busts instantly whenever the worker content actually changes.
  app.use("/sw.js", async (c) => {
    c.header("Cache-Control", "no-cache, must-revalidate");
    const swPath = path.resolve(distPath, "sw.js");
    return c.body(fs.readFileSync(swPath), 200, {
      "content-type": "text/javascript; charset=utf-8",
    });
  });

  // The React Learn landing owns the bare /learn route. The static textbook
  // lives under /learn/* — its own index.html remains reachable at /learn/
  // (trailing slash) and /learn/index.html. Without this, serveStatic's
  // directory index shadows the React route, and the textbook's relative
  // assets ("assets/site.css") resolve against "/" and 404.
  app.use("/learn", async (c) => {
    const indexPath = path.resolve(distPath, "index.html");
    return c.html(fs.readFileSync(indexPath, "utf-8"));
  });

  app.use("*", serveStatic({ root: "./dist/public" }));

  app.notFound((c) => {
    // API + build assets 404 as JSON/empty — a missing hashed asset must
    // never be served HTML (MIME mismatch hides the real error).
    if (c.req.method !== "GET" || c.req.path.startsWith("/api/") || c.req.path.startsWith("/assets/")) {
      return c.json({ error: "Not Found" }, 404);
    }
    // Every other GET is an SPA route: serve the shell REGARDLESS of Accept.
    // Gating on `Accept: text/html` here poisoned the service worker's
    // precache (cache.add() sends Accept: */* → cached a 404 JSON body as
    // the "/live" shell, v13 outage). Browsers, curl, fetchers all get HTML.
    const indexPath = path.resolve(distPath, "index.html");
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}
