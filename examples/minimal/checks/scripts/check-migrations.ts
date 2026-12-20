import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), "packages/api/src/db/migrations");
if (!existsSync(dir)) {
  console.error("check-migrations: missing packages/api/src/db/migrations");
  process.exit(1);
}

const files = readdirSync(dir)
  .filter((name) => name.endsWith(".sql"))
  .toSorted();
if (files.length === 0) {
  console.error("check-migrations: no SQL migrations");
  process.exit(1);
}

const seen = new Set<string>();
for (const [index, file] of files.entries()) {
  const match = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(file);
  if (!match) {
    console.error(`check-migrations: ${file} must match NNNN_name.sql`);
    process.exit(1);
  }
  const expected = String(index + 1).padStart(4, "0");
  if (match[1] !== expected) {
    console.error(`check-migrations: expected ${expected}_*.sql, found ${file}`);
    process.exit(1);
  }
  const sql = readFileSync(join(dir, file), "utf8");
  if (!sql.includes("audit_log") && index === 0) {
    console.error("check-migrations: first migration must create audit_log");
    process.exit(1);
  }
  if (seen.has(file)) {
    console.error(`check-migrations: duplicate ${file}`);
    process.exit(1);
  }
  seen.add(file);
}

console.log("check-migrations: ok");
