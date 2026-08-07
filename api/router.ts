import { createRouter, publicQuery } from "./middleware";
import { weatherRouter } from "./weather/router";
import { raobRouter } from "./weather/raob-router";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  weather: weatherRouter,
  raob: raobRouter,
});

export type AppRouter = typeof appRouter;
