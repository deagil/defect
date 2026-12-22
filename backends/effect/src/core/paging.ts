import { createHash } from "node:crypto";
import { getColumnTable, getTableName, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { Cause, Effect, Schema } from "effect";
import { InvalidInput } from "./failures.js";

// Lists in pages. A cursor holds the sort values of the last row a caller got, and the next page is
// what comes after it. So a new row never pushes one onto the next page, as it would with an offset.

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** Inputs of an action that lists things: `input: Schema.Struct({ status, ...pageInput })`. */
export const pageInput = {
  cursor: Schema.optionalKey(
    Schema.String.annotate({ description: "The nextCursor of the page before. Leave it out for the first page." }),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_LIMIT })).annotate({
      description: "How many to return at most.",
    }),
  ),
};

/** Outputs of the same action: `output: Schema.Struct({ invoices, ...pageOutput })`. */
export const pageOutput = {
  nextCursor: Schema.NullOr(Schema.String).annotate({
    description: "Pass it as cursor, with the same filters, for the next page. Null on the last one.",
  }),
};

export type PageRequest = { cursor?: string | undefined; limit?: number | undefined };

/** What a list is sorted by. Together the columns must be different for every row, so end with the id. */
export type PageOrder = { direction: "asc" | "desc"; columns: readonly [PgColumn, ...PgColumn[]] };

/** Newest or largest first: `descending(invoices.createdAt, invoices.id)`. */
export const descending = (...columns: PageOrder["columns"]): PageOrder => ({ direction: "desc", columns });
/**
 * Oldest or smallest first.
 * @public Apps call this from their actions.
 */
export const ascending = (...columns: PageOrder["columns"]): PageOrder => ({ direction: "asc", columns });

/** The parts of a query that make it return one page. It needs all of them. */
export type Page = {
  /** Select it as `pageKey`. */
  key: SQL<string>;
  /** Only rows after the cursor. Undefined on the first page. */
  after: SQL | undefined;
  orderBy: SQL[];
  /** One more than asked for, which tells whether there is another page. */
  limit: number;
};

const list = (parts: SQL[]) => sql.join(parts, sql`, `);

/** Tells cursors of differently sorted lists apart. */
function orderTag({ direction, columns }: PageOrder): string {
  const names = columns.map((column) => `${getTableName(getColumnTable(column))}.${column.name}`);
  return createHash("sha256")
    .update([direction, ...names].join(" "))
    .digest("base64url")
    .slice(0, 8);
}

const Key = Schema.fromJsonString(Schema.Array(Schema.String));
const readKey = Schema.decodeUnknownEffect(Key);

const badCursor = () =>
  new InvalidInput({ message: "This cursor is not from this list. Leave it out to start from the first page." });

const readCursor = Effect.fnUntraced(function* (cursor: string, order: PageOrder) {
  const text = Buffer.from(cursor, "base64url").toString();
  const [tag, ...values] = yield* Effect.mapError(readKey(text), badCursor);
  if (tag !== orderTag(order) || values.length !== order.columns.length) return yield* badCursor();
  return values;
});

const writeCursor = (key: string, order: PageOrder): string => {
  const values: unknown[] = JSON.parse(key);
  return Buffer.from(JSON.stringify([orderTag(order), ...values])).toString("base64url");
};

/** Whether Postgres could not read a value, such as a date in a cursor that someone made up. */
function isBadValue(error: unknown): boolean {
  for (let each = error; typeof each === "object" && each !== null;) {
    const code: unknown = Reflect.get(each, "code");
    if (typeof code === "string") return code.startsWith("22");
    // Drizzle's error holds a `Cause`, whose error holds a reason, which holds what Postgres said.
    each = Cause.isCause(each) ? Cause.squash(each) : (Reflect.get(each, "cause") ?? Reflect.get(each, "reason"));
  }
  return false;
}

/**
 * One page of a query. For a table with access rules, use `page` of its rules instead.
 *
 *   const { rows, nextCursor } = yield* paged(input, descending(notes.createdAt, notes.id), (page) =>
 *     db.select({ id: notes.id, text: notes.text, pageKey: page.key }).from(notes)
 *       .where(and(eq(notes.topic, topic), page.after)).orderBy(...page.orderBy).limit(page.limit));
 *
 * The caller can read the sort values in the cursor, so do not sort by something they may not see.
 */
export const paged = Effect.fnUntraced(function* <Row extends { pageKey: string }, E, R>(
  { cursor, limit = DEFAULT_LIMIT }: PageRequest,
  order: PageOrder,
  query: (page: Page) => Effect.Effect<Row[], E, R>,
) {
  const { columns, direction } = order;
  // A comparison with null is never true, so rows without a value would be left out without a word.
  const nullable = columns.find((column) => !column.notNull);
  if (nullable) throw new Error(`${nullable.name} can be null, so a list in pages cannot be sorted by it`);
  const from = cursor === undefined ? undefined : yield* readCursor(cursor, order);
  const found = yield* query({
    // As text, because a JavaScript Date would lose the microseconds and with them some rows.
    key: sql<string>`json_build_array(${list(columns.map((column) => sql`${column}::text`))})::text`,
    after:
      from &&
      sql`(${list(columns.map((column) => sql`${column}`))}) ${sql.raw(direction === "desc" ? "<" : ">")} (${list(from.map((value) => sql`${value}`))})`,
    orderBy: columns.map((column) => sql`${column} ${sql.raw(direction)}`),
    limit: limit + 1,
  }).pipe(Effect.mapError((error) => (from && isBadValue(error) ? badCursor() : error)));
  const rows = found.slice(0, limit);
  const last = rows.at(-1);
  return { rows, nextCursor: found.length > limit && last ? writeCursor(last.pageKey, order) : null };
});
