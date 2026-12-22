import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

  it("knows a database from when dstack's first migration was among the app's", async () => {
    await pool.query("UPDATE dstack.migrations SET id = '0001_init.sql' WHERE id = 'dstack/0001_init.sql'");
    await migrate(database.url);
    const { rows } = await pool.query("SELECT id FROM dstack.migrations WHERE id LIKE '%0001_init.sql' ORDER BY id");
    expect(rows).toEqual([{ id: "0001_init.sql" }, { id: "dstack/0001_init.sql" }]);
  });
});

describe("the order of migrations", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  const root = mkdtempSync(join(tmpdir(), "dstack-migrations-"));
  const add = (file: string, sql: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), sql);
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = createPool(database.url);
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
    rmSync(root, { recursive: true });
  });

  it("runs dstack's, then each feature's, then the app's, which may have the same names", async () => {
    add("0001_init.sql", "CREATE TABLE mine (note text REFERENCES notes (id))");
    add("a_feature/0001_init.sql", "CREATE TABLE notes (id text PRIMARY KEY REFERENCES base (id))");
    add("dstack/0001_init.sql", "CREATE TABLE base (id text PRIMARY KEY)");
    await migrate(database.url, root);
    const { rows } = await pool.query("SELECT id FROM dstack.migrations ORDER BY id");
    expect(rows.map(({ id }: { id: string }) => id).toSorted()).toEqual([
      "0001_init.sql",
      "a_feature/0001_init.sql",
      "dstack/0001_init.sql",
    ]);
  });

  it("runs a new dstack migration in a database where the app is already further", async () => {
    add("0002_more.sql", "ALTER TABLE mine ADD COLUMN more text");
    await migrate(database.url, root);
    add("dstack/0002_later.sql", "ALTER TABLE base ADD COLUMN later text");
    await migrate(database.url, root);
    await expect(pool.query("SELECT later FROM base")).resolves.toMatchObject({ rowCount: 0 });
  });
});
