import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "migrations");

export async function migrate(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // Instances that start together take turns. Closing the connection releases the lock.
    await client.query("SELECT pg_advisory_lock(hashtextextended('dstack_migrations', 0))");
    // Unqualified names in migrations mean public, whatever the role is called.
    await client.query("SET search_path TO public");
    await client.query("CREATE SCHEMA IF NOT EXISTS dstack");
    await client.query(`
      CREATE TABLE IF NOT EXISTS dstack.migrations (
        id text PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .toSorted();
    for (const file of files) {
      const applied = await client.query("SELECT 1 FROM dstack.migrations WHERE id = $1", [file]);
      if ((applied.rowCount ?? 0) > 0) continue;
      const sql = readFileSync(join(migrationsDir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO dstack.migrations (id) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }
  await migrate(databaseUrl);
  console.log("migrations applied");
}
