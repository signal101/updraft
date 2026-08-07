import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { z } from "zod";
import { createRouter, publicQuery } from "../middleware";
import { FIELD_IDS, MODEL_IDS, RUN_TOKEN_RE } from "../../src/lib/models";
import type { FieldId, ModelId } from "../../src/lib/models";
import { getModelFramePng, getModelFrames, getModelLegendPng, listRuns } from "./models";
import { getModelSounding, msoundingInput } from "./msounding";

// Numerical-model preview router + Hono PNG proxy routes.
// tRPC: models.frames({model, field, run?}) → { run, runToken, times, stale }
// and models.runs({model}) → { runs } (never throws — failures come back as
// { ok: false, reason }).
// Hono: GET /api/model-frame?model&field&time&run? and
// /api/model-legend?model&field stream proxied ncWMS PNG bytes (client calls
// these from MapLibre image sources, so they must be plain GETs, not tRPC).

const selectionInput = z.object({
  model: z.enum(MODEL_IDS),
  field: z.enum(FIELD_IDS),
});

const framesInput = selectionInput.extend({
  run: z.string().regex(RUN_TOKEN_RE).optional(),
});

export const modelsRouter = createRouter({
  frames: publicQuery
    .input(framesInput)
    .query(({ input }) => getModelFrames(input.model, input.field, input.run)),
  runs: publicQuery.input(z.object({ model: z.enum(MODEL_IDS) })).query(({ input }) => listRuns(input.model)),
  // Model point sounding (v11 Wave 1D): gridded skew-T profile at a clicked
  // map point. Never throws — failures come back { ok: false, reason }.
  sounding: publicQuery
    .input(msoundingInput)
    .query(({ input }) => getModelSounding(input.model, input.lat, input.lon, input.run, input.fh ?? 0)),
});

function parseSelection(modelQ: string | undefined, fieldQ: string | undefined): { model: ModelId; field: FieldId } | null {
  const parsed = selectionInput.safeParse({ model: modelQ, field: fieldQ });
  return parsed.success ? parsed.data : null;
}

function pngResponse(body: ArrayBuffer, contentType: string) {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": contentType,
      // Frames for a given run are immutable; the URL embeds the time so a
      // 2 h browser/proxy cache is safe. Run rolls pick up new times.
      "cache-control": "public, max-age=7200",
    },
  });
}

/**
 * Plain GET PNG proxy routes. Register BEFORE the `/api/*` 404 catch-all in
 * api/boot.ts.
 */
export function registerModelRoutes(app: Hono<{ Bindings: HttpBindings }>) {
  app.get("/api/model-frame", async (c) => {
    const sel = parseSelection(c.req.query("model"), c.req.query("field"));
    const time = c.req.query("time") ?? "";
    const run = c.req.query("run") ?? undefined;
    if (!sel || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(time) || (run != null && !RUN_TOKEN_RE.test(run))) {
      return c.json({ error: "bad model/field/time/run" }, 400);
    }
    const res = await getModelFramePng(sel.model, sel.field, time, run);
    if (!res.ok) return c.json({ error: "model frame unavailable", reason: res.reason }, 502);
    return pngResponse(res.body, res.contentType);
  });

  app.get("/api/model-legend", async (c) => {
    const sel = parseSelection(c.req.query("model"), c.req.query("field"));
    if (!sel) return c.json({ error: "bad model/field" }, 400);
    const res = await getModelLegendPng(sel.model, sel.field);
    if (!res.ok) return c.json({ error: "model legend unavailable", reason: res.reason }, 502);
    return pngResponse(res.body, res.contentType);
  });
}
