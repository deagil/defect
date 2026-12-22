// Migrations are numbered without gaps: the app's in db/migrations/, dstack's in db/migrations/dstack/, and
// those of a feature in a folder with its name. Each has numbers of its own, so none ever clash.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd(), "apps/server/src/db/migrations");

function fail(message: string): never {
  console.error(`check-migrations: ${message}`);
  process.exit(1);
}

function checkFolder(folder: string, firsts: number[]): void {
  const files = readdirSync(join(root, folder))
    .filter((name) => name.endsWith(".sql"))
    .toSorted();
  let expected: number | undefined;
  for (const file of files) {
    const where = join(folder, file);
    const number = Number(/^(\d{4})_[a-z0-9_]+\.sql$/.exec(file)?.[1] ?? fail(`${where} must match NNNN_name.sql`));
    expected ??= firsts.find((first) => first === number) ?? firsts[0] ?? 1;
    if (number !== expected) {
      fail(`expected ${join(folder, String(expected).padStart(4, "0"))}_*.sql, found ${where}`);
    }
    expected += 1;
  }
}

const init = "dstack/0001_init.sql";
if (!existsSync(join(root, init))) fail(`missing apps/server/src/db/migrations/${init}`);
if (!readFileSync(join(root, init), "utf8").includes("action_log")) fail(`${init} must create action_log`);

const { features }: { features: Record<string, unknown> } = JSON.parse(
  readFileSync(join(process.cwd(), "dstack.json"), "utf8"),
);
for (const entry of readdirSync(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  if (entry.name !== "dstack" && !(entry.name in features)) {
    fail(`${entry.name}/ is not a feature of this app. The app's own migrations go straight in db/migrations/`);
  }
  checkFolder(entry.name, [1]);
}
// Apps made when dstack's first migration was among theirs have it as 0001, and start at 0002.
checkFolder("", [1, 2]);

console.log("check-migrations: ok");
