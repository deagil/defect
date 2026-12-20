import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { PgClient } from "@effect/sql-pg";
import { Effect, Redacted } from "effect";
import pg from "pg";

export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl });
}

export function pgClientLayer(databaseUrl: string) {
  return PgClient.layer({
    url: Redacted.make(databaseUrl),
  });
}

export const drizzleDb = PgDrizzle.makeWithDefaults().pipe(Effect.provide(PgDrizzle.DefaultServices));
