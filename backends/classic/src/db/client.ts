import { log } from "../core/log.js";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

/** Anything queries can run on: the pool, or one transaction. */
export type Executor = NodePgDatabase;
export type Database = Executor & { $client: pg.Pool };

export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (error) => {
    log("error", "idle database connection failed", { error });
  });
  return pool;
}

export function createDb(pool: pg.Pool): Database {
  return drizzle({ client: pool });
}
