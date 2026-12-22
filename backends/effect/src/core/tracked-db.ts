import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { getTableColumns, type InferInsertModel, type InferSelectModel, type SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { getTableConfig, type PgTable, type PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Forbidden } from "./failures.js";
import { redactRow, sensitiveValues } from "./sensitive.js";
import { Effect } from "effect";

export type RecordChange = {
  recordTable: string;
  recordId: string;
  op: "insert" | "update" | "delete";
  before: unknown;
  after: unknown;
};

/** Anything queries can run on: the database, or one transaction. */
export type Executor = Pick<EffectPgDatabase, "select" | "insert" | "update" | "delete" | "execute">;
export type Reader = Pick<Executor, "select">;

type Rows<T extends PgTable, E = never> = Effect.Effect<InferSelectModel<T>[], EffectDrizzleQueryError | E>;

// dstack:multi-tenant
/** `Db` fills in the organisation. */
type InsertValues<T extends PgTable> = Omit<InferInsertModel<T>, "orgId">;
// dstack:end multi-tenant
// dstack:single-tenant
// type InsertValues<T extends PgTable> = InferInsertModel<T>;
// dstack:end single-tenant

/**
 * What the `Db` service is. Every method writes its own change-log
 * entries, so a handler cannot change a row without leaving a record of it.
 */
export type TrackedDb = Reader & {
  insert: <T extends PgTable>(
    table: T,
  ) => {
    values: (values: InsertValues<T> | InsertValues<T>[]) => Rows<T>;
  };
  update: <T extends PgTable>(
    table: T,
  ) => {
    set: (values: PgUpdateSetSource<T>) => {
      /** Fails with `Forbidden` if access rules keep one of the fields from the caller. */
      where: (where: SQL | undefined) => Rows<T, Forbidden>;
    };
  };
  delete: <T extends PgTable>(table: T) => { where: (where: SQL | undefined) => Rows<T> };
};

type Row = Record<string, unknown>;

/** Drizzle cannot work out the row type of a generic table. */
function asRows(rows: unknown): Row[] {
  if (!Array.isArray(rows)) throw new Error("the query did not return rows");
  return rows;
}

/** Only the runner writes dstack's tables, and only better-auth writes its own. */
const PROTECTED_SCHEMAS = new Set(["dstack", "auth"]);
/** Except who holds what, which the roles actions change so that every change is logged. */
const ACTION_WRITABLE = new Set([
  "dstack.role",
  "dstack.role_permission",
  "dstack.user_role",
  "dstack.permission_grants",
  // dstack:multi-tenant
  // The org actions change these. better-auth only adds to them.
  "auth.member",
  "auth.invitation",
  // dstack:end multi-tenant
]);

/** What the change log calls a table: with its schema, unless that is the app's own. */
export function recordTableName(table: PgTable): string {
  const { schema, name } = getTableConfig(table);
  return schema ? `${schema}.${name}` : name;
}

/** The table's own name, also when `source` is an alias of it. */
export function originalName(source: PgTable): string {
  const name: unknown = Reflect.get(source, Symbol.for("drizzle:OriginalName"));
  const schema: unknown = Reflect.get(source, Symbol.for("drizzle:Schema"));
  return typeof schema === "string" ? `${schema}.${String(name)}` : String(name);
}

function describeTable(table: PgTable) {
  const config = getTableConfig(table);
  const qualified = recordTableName(table);
  if (config.schema && PROTECTED_SCHEMAS.has(config.schema) && !ACTION_WRITABLE.has(qualified)) {
    throw new Error(`${qualified} cannot be written from an action`);
  }
  const composite = config.primaryKeys[0]?.columns.map((column) => column.name) ?? [];
  const single = config.columns.filter((column) => column.primary).map((column) => column.name);
  const keyColumns = composite.length > 0 ? composite : single;
  if (keyColumns.length === 0) throw new Error(`${config.name} needs a primary key to be written through an action`);

  const keyProperties = Object.entries(getTableColumns(table))
    .filter(([, column]) => keyColumns.includes(column.name))
    .map(([property]) => property);
  return { name: qualified, idOf: (row: Row) => keyProperties.map((property) => String(row[property])).join(":") };
}

function requireWhere(where: SQL | undefined, verb: string, table: string): SQL {
  if (!where) throw new Error(`${verb} on ${table} needs a where clause`);
  return where;
}

/** What the change-tracking handle needs to know about access rules. */
export type WriteGuard = {
  /** The rows about to change, whole, for the change log. */
  before: (table: PgTable, where: SQL) => Effect.Effect<Row[], EffectDrizzleQueryError>;
  /** Fails if the caller may not change one of these fields on one of those rows. */
  check: (table: PgTable, values: Row, where: SQL) => Effect.Effect<void, Forbidden | EffectDrizzleQueryError>;
  /** A changed row as the handler gets it. Using a field that some people may not see throws. */
  conceal: (table: PgTable, row: Row) => Row;
};

/** Without access rules in play, as for code that is not an action. */
export const noGuard = (tx: Pick<Executor, "select">): WriteGuard => ({
  before: (table, where) => tx.select().from(table).where(where).for("update"),
  check: () => Effect.void,
  conceal: (_table, row) => row,
});

/**
 * `secrets` collects the values of sensitive columns as they are written, so an error report can
 * scrub them even when the write itself failed, for example on a unique violation.
 */
export function trackWrites(
  tx: Executor,
  changes: RecordChange[],
  secrets: Set<string> = new Set(),
  guard: WriteGuard = noGuard(tx),
): TrackedDb {
  const keep = (table: PgTable, row: Row | null | undefined) => {
    for (const value of sensitiveValues(table, row)) secrets.add(value);
  };
  const tracked = {
    select: tx.select.bind(tx),
    insert: (table: PgTable) => ({
      values: Effect.fn("TrackedDb.insert")(function* (values: Row | Row[]) {
        for (const value of Array.isArray(values) ? values : [values]) keep(table, value);
        const { name, idOf } = describeTable(table);
        const rows = asRows(yield* tx.insert(table).values(values).returning());
        for (const row of rows) {
          changes.push({
            recordTable: name,
            recordId: idOf(row),
            op: "insert",
            before: null,
            after: redactRow(table, row),
          });
        }
        return rows.map((row) => guard.conceal(table, row));
      }),
    }),
    update: (table: PgTable) => ({
      set: (values: Row) => ({
        where: Effect.fn("TrackedDb.update")(function* (where: SQL | undefined) {
          keep(table, values);
          const { name, idOf } = describeTable(table);
          const filter = requireWhere(where, "update", name);
          const before = asRows(yield* guard.before(table, filter));
          yield* guard.check(table, values, filter);
          const rows = asRows(yield* tx.update(table).set(values).where(filter).returning());
          const previous = new Map(before.map((row) => [idOf(row), row]));
          for (const row of rows) {
            const id = idOf(row);
            changes.push({
              recordTable: name,
              recordId: id,
              op: "update",
              before: redactRow(table, previous.get(id) ?? null),
              after: redactRow(table, row),
            });
          }
          return rows.map((row) => guard.conceal(table, row));
        }),
      }),
    }),
    delete: (table: PgTable) => ({
      where: Effect.fn("TrackedDb.delete")(function* (where: SQL | undefined) {
        const { name, idOf } = describeTable(table);
        const rows = asRows(
          yield* tx
            .delete(table)
            .where(requireWhere(where, "delete", name))
            .returning(),
        );
        for (const row of rows) {
          changes.push({
            recordTable: name,
            recordId: idOf(row),
            op: "delete",
            before: redactRow(table, row),
            after: null,
          });
        }
        return rows.map((row) => guard.conceal(table, row));
      }),
    }),
  };
  // Drizzle cannot infer rows for a generic table, so they are plain records above and exact on TrackedDb.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return tracked as unknown as TrackedDb;
}
