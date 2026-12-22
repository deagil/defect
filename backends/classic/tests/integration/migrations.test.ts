import { getTableColumns, is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import * as schema from "../../src/db/schema.js";
import { temporaryDatabase } from "../support/database.js";

const exported: unknown[] = Object.values(schema);
const tables = exported.filter((value): value is PgTable => is(value, PgTable));

describe("migrations", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = createPool(database.url);
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it("survives several instances starting at once", async () => {
    const started = await Promise.allSettled(Array.from({ length: 6 }, () => migrate(database.url)));
    expect(started.filter((result) => result.status === "rejected")).toEqual([]);
  });

  it("produces exactly the columns the Drizzle schema describes", async () => {
    const { rows } = await pool.query<{ column: string }>(
      `SELECT table_schema || '.' || table_name || '.' || column_name || ' ' || is_nullable || ' ' ||
              CASE data_type
                WHEN 'timestamp with time zone' THEN 'timestamptz'
                WHEN 'ARRAY' THEN ltrim(udt_name, '_') || '[]'
                ELSE data_type
              END AS column
         FROM information_schema.columns
        WHERE table_schema IN ('public', 'auth', 'dstack')
          AND (table_schema, table_name) NOT IN (SELECT table_schema, table_name FROM information_schema.views)
          AND NOT (table_schema = 'dstack' AND table_name = 'migrations')`,
    );
    const described = tables.flatMap((table) =>
      Object.values(getTableColumns(table)).map((column) => {
        const base = column.getSQLType().replace("timestamp with time zone", "timestamptz");
        const type = "dimensions" in column && column.dimensions ? `${base}[]` : base;
        const config = getTableConfig(table);
        const name = `${config.schema ?? "public"}.${config.name}`;
        return `${name}.${column.name} ${column.notNull || column.primary ? "NO" : "YES"} ${type}`;
      }),
    );
    expect(rows.map((row) => row.column).toSorted()).toEqual(described.toSorted());
  });
});
