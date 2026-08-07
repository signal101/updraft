import { createRouter, publicQuery } from "./middleware";
import { weatherRouter } from "./weather/router";
import { raobRouter } from "./weather/raob-router";
import { modelsRouter } from "./weather/models-router";
import { satelliteRouter } from "./weather/sat";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  weather: weatherRouter,
  raob: raobRouter,
  models: modelsRouter,
  satellite: satelliteRouter,
});

export type AppRouter = typeof appRouter;
