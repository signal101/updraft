import devServer from "@hono/vite-dev-server"
import path from "path"
import fs from "fs"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'

// maplibre-gl v6 locates its web worker at runtime as a sibling of the built
// chunk (`new URL('./maplibre-gl-worker.mjs', import.meta.url)`), a computed
// path the bundler cannot statically resolve — so the worker would 404 in
// production and the map engine would never start. Ship the worker and its
// shared module as plain assets next to the chunks.
function maplibreWorkerAssets(): Plugin {
  return {
    name: 'maplibre-worker-assets',
    apply: 'build',
    closeBundle() {
      const src = path.resolve(__dirname, 'node_modules/maplibre-gl/dist');
      const out = path.resolve(__dirname, 'dist/public/assets');
      // FUSE mounts occasionally surface the assets dir late — never ENOENT.
      fs.mkdirSync(out, { recursive: true });
      for (const f of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
        fs.copyFileSync(path.join(src, f), path.join(out, f));
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    // Build stamp — versions the service-worker caches (updraft-*-v{build})
    // and the /sw.js?v= registration URL (src/lib/sw-register.ts).
    __UPDRAFT_BUILD__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }),
    inspectAttr(), react(), maplibreWorkerAssets()],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@contracts": path.resolve(__dirname, "./contracts"),
      "@db": path.resolve(__dirname, "./db"),
      "db": path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
});
