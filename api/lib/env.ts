import "dotenv/config";

// Platform-scaffolded vars (APP_ID/APP_SECRET/DATABASE_URL) are currently
// unused by any route — weather data is all live upstream. They must not
// gate boot: a missing var only matters when a feature actually consumes it
// (getDb() throws a clear error if DATABASE_URL is unset at query time).
function optional(name: string): string {
  return process.env[name] ?? "";
}

export const env = {
  appId: optional("APP_ID"),
  appSecret: optional("APP_SECRET"),
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: optional("DATABASE_URL"),
};
