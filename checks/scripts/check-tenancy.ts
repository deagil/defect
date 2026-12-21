// In a multi-tenant app every table belongs to an organisation. Fails for an app table without a
// required org_id, or with a unique constraint that spans organisations.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type Column = { name: string; notNull: boolean; isUnique: boolean; primary: boolean; getSQLType: () => string };
type Constraint = { columns: Column[]; name?: string };
type Index = { config: { unique: boolean; name?: string; columns: { name?: string }[] } };
type TableConfig = {
  name: string;
  schema: string | undefined;
  columns: Column[];
  primaryKeys: Constraint[];
  uniqueConstraints: Constraint[];
  indexes: Index[];
};
type Drizzle = { PgTable: unknown; getTableConfig: (table: unknown) => TableConfig };

const server = join(process.cwd(), "apps/server");
const load = async <T>(path: string): Promise<T> => {
  // The app's own module, whose shape is described above.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return (await import(pathToFileURL(path).href)) as T;
};
const drizzle = await load<Drizzle & { is?: unknown }>(
  createRequire(join(server, "package.json")).resolve("drizzle-orm/pg-core"),
);
const schema = await load<Record<string, unknown>>(join(server, "src/db/schema.ts"));

const isTable = (value: unknown): boolean =>
  typeof value === "object" && value !== null && Symbol.for("drizzle:IsDrizzleTable") in value;
/** dstack's and better-auth's own tables, which hold their rules in the code that uses them. */
const PLATFORM = new Set(["auth", "dstack"]);

const problems: string[] = [];
for (const table of Object.values(schema).filter(isTable)) {
  const config = drizzle.getTableConfig(table);
  if (config.schema && PLATFORM.has(config.schema)) continue;
  const orgId = config.columns.find((column) => column.name === "org_id");
  if (!orgId?.notNull) {
    problems.push(
      `${config.name} needs a required org_id: ` +
        'orgId: text("org_id").notNull().references(() => organisation.id, { onDelete: "cascade" })',
    );
    continue;
  }
  const spans = (names: (string | undefined)[], what: string) => {
    // A random id cannot repeat, so it says nothing about other organisations.
    const random = names.every((name) => {
      const column = config.columns.find((candidate) => candidate.name === name);
      return column?.getSQLType() === "uuid";
    });
    if (!random && !names.includes("org_id")) {
      problems.push(
        `${config.name}: the ${what} on ${names.join(", ")} covers every organisation. Add org_id to it, ` +
          "so that one organisation's values never clash with another's.",
      );
    }
  };
  for (const column of config.columns) {
    if (column.isUnique) spans([column.name], "unique constraint");
  }
  for (const key of config.primaryKeys)
    spans(
      key.columns.map((column) => column.name),
      "primary key",
    );
  for (const unique of config.uniqueConstraints)
    spans(
      unique.columns.map((column) => column.name),
      "unique constraint",
    );
  for (const { config: index } of config.indexes) {
    if (index.unique)
      spans(
        index.columns.map((column) => column.name),
        "unique index",
      );
  }
}

if (problems.length > 0) {
  console.error(`check-tenancy:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log("check-tenancy: ok");
