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
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    const indexPath = path.resolve(distPath, "index.html");
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}
