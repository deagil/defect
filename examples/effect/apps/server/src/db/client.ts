import { log } from "../core/log.js";
import { PgClient } from "@effect/sql-pg";
import { type EffectPgDatabase, makeWithDefaults } from "drizzle-orm/effect-postgres";
import { Context, Layer, Redacted } from "effect";
import pg from "pg";

/** Used by better-auth and the migration runner, which are not Effect programs. */
export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (error) => {
    log("error", "idle database connection failed", { error });
  });
  return pool;
}

export class AppDb extends Context.Service<AppDb, EffectPgDatabase>()("dstack/AppDb") {}

/** The database for actions, and the SQL client that the workflow engine stores its state with. */
export function databaseLayer(databaseUrl: string) {
  return Layer.effect(AppDb, makeWithDefaults()).pipe(
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(databaseUrl) })),
  );
}
