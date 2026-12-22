import {
  and,
  asc,
  eq,
  getColumnTable,
  getTableColumns,
  type InferSelectModel,
  is,
  ne,
  or,
  SQL,
  sql,
} from "drizzle-orm";
import { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { Sight } from "./context.js";
import { Forbidden } from "./failures.js";
import { type Asker, columnOf, type Key } from "./links.js";
import {
  type AllExcept,
  type AlwaysShown,
  covers,
  type Reach,
  rowFilter,
  type Rules,
  rulesFor,
  unlimited,
} from "./rules.js";
import type { Page } from "./paging.js";
import type { Reader, WriteGuard } from "./tracked-db.js";

// Which fields of a record a caller may see and change. Rows are in record-access.ts.
//
// A hidden field is left out of the row, and its type says it can be missing. Reading one any other
// way than through `select` below fails for everyone, whatever they may see, so that the first test
// finds the mistake and not the first person who should not have seen it.

type Row = Record<string, unknown>;

type HiddenBy<T extends PgTable, V> =
  V extends AllExcept<infer K> ? K : V extends readonly (infer L)[] ? Exclude<Key<T>, L> : never;

/** The fields that at least one rule hides. */
export type Hideable<T extends PgTable, R> = Exclude<
  { [N in keyof R]: R[N] extends { view: infer V } ? HiddenBy<T, V> : never }[keyof R],
  AlwaysShown
> &
  Key<T>;

type Simplify<X> = { [K in keyof X]: X[K] };
/** A row as a caller sees it: fields that a rule hides may be missing. */
export type Seen<T extends PgTable, H extends string> = Simplify<
  Omit<InferSelectModel<T>, H> & { [K in H & Key<T>]?: InferSelectModel<T>[K] }
>;

// Finding hidden fields in a query ---------------------------------------------------------------

/** The columns and tables that a condition or a list of fields names. Subqueries were checked when they were built. */
function* named(value: unknown): Generator<PgColumn | PgTable> {
  if (is(value, PgColumn) || is(value, PgTable)) yield value;
  else if (is(value, SQL)) for (const chunk of value.queryChunks) yield* named(chunk);
  else if (is(value, SQL.Aliased)) yield* named(value.sql);
  else if (Array.isArray(value)) for (const each of value) yield* named(each);
}

const keyOf = (table: PgTable, column: PgColumn): string =>
  Object.entries(getTableColumns(table)).find(([, each]) => each.name === column.name)?.[0] ?? column.name;

function hidden(column: PgColumn, reach: Reach): { rules: Rules; key: string } | null {
  const table = getColumnTable(column);
  if (!is(table, PgTable)) return null;
  const rules = rulesFor(table);
  if (!rules || unlimited(rules, reach)) return null;
  const key = keyOf(table, column);
  return rules.hideable.includes(key) ? { rules, key } : null;
}

/** Refuses a part of a query that would tell the caller something about a field they may not see. */
export function refuseHidden(value: unknown, reach: Reach, allowed?: { table: PgTable; key: string }): void {
  for (const each of named(value)) {
    if (is(each, PgTable)) {
      const rules = rulesFor(each);
      if (!rules || unlimited(rules, reach)) continue;
      throw new Error(`${rules.name} has access rules, so raw SQL cannot read it. Use a query on Db or ReadDb.`);
    }
    const found = hidden(each, reach);
    if (!found) continue;
    if (allowed && found.key === allowed.key && found.rules === rulesFor(allowed.table)) continue;
    throw new Error(
      `${found.rules.name}.${found.key} is hidden from some people, so a plain query cannot use it. ` +
        "Read it with `select` of the table's access rules, which leaves it out for them.",
    );
  }
}

/** The same for a list of fields: `{ id: company.id, more: { name: company.name } }`. */
export function refuseHiddenFields(fields: unknown, reach: Reach): void {
  if (is(fields, PgTable)) refuseWholeRow(fields, reach);
  else if (is(fields, PgColumn) || is(fields, SQL) || is(fields, SQL.Aliased)) refuseHidden(fields, reach);
  else if (typeof fields === "object" && fields !== null && !("getSQL" in fields)) {
    for (const field of Object.values(fields)) refuseHiddenFields(field, reach);
  }
}

export function refuseWholeRow(table: unknown, reach: Reach): void {
  if (!is(table, PgTable)) return;
  const rules = rulesFor(table);
  if (!rules || rules.hideable.length === 0 || unlimited(rules, reach)) return;
  throw new Error(
    `${rules.name} has fields that are hidden from some people (${rules.hideable.join(", ")}), so its whole rows ` +
      "cannot be read here. Name the fields you need, or use `select` of its access rules.",
  );
}

// Reading ----------------------------------------------------------------------------------------

export type SelectOptions = {
  where?: SQL | undefined;
  orderBy?: SQL | PgColumn | readonly (SQL | PgColumn)[] | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
  /** Makes others who want to change these rows wait until this action ends. Only in a write. */
  lock?: boolean | undefined;
  /** The whole row, for a decision the handler makes. Do not return the hidden fields. */
  everyField?: boolean | undefined;
};

/** For each rule, whether it holds for the row. Never null, which would count as neither. */
const holding = (rules: Rules, asker: Asker) =>
  Object.fromEntries(
    rules.each.map((rule, index) => [`r${index}`, sql<boolean>`(${rule.holds(rules.table, asker)}) is true`]),
  );

const shownKeys = (rules: Rules, held: Row): string[] =>
  Object.keys(getTableColumns(rules.table)).filter((key) =>
    rules.each.some((rule, index) => held[`r${index}`] === true && covers(rule.view, key)),
  );

/** Rows of a table with access rules, each without the fields this caller may not see. */
export const selectSeen = Effect.fn("selectSeen")(function* (rules: Rules, options: SelectOptions, page?: Page) {
  const { raw, reach } = yield* Sight;
  const { table } = rules;
  const whole = options.everyField === true || rules.hideable.length === 0 || unlimited(rules, reach);
  const order = page?.orderBy ?? [options.orderBy ?? asc(columnOf(table, "id"))].flat();

  // Filtering or sorting by a field says something about it, so rows where it is hidden drop out.
  const conditions: (SQL | undefined)[] = [rowFilter(table, "view", reach), options.where, page?.after];
  if (!whole) {
    for (const part of [options.where, order]) {
      for (const each of named(part)) {
        const found = is(each, PgColumn) ? hidden(each, reach) : null;
        if (found?.rules === rules) conditions.push(rules.allowsField(table, "view", found.key, reach.asker));
        else refuseHidden(each, reach);
      }
    }
  }

  let query = raw
    .select({
      row: getTableColumns(table),
      held: whole ? { r0: sql<boolean>`true` } : holding(rules, reach.asker),
      key: page?.key ?? sql<string>`''`,
    })
    .from(table)
    .where(and(...conditions))
    .orderBy(...order)
    .$dynamic();
  const limit = page?.limit ?? options.limit;
  if (limit !== undefined) query = query.limit(limit);
  if (options.offset !== undefined) query = query.offset(options.offset);
  if (options.lock) query = query.for("update");
  const found: { row: Row; held: Row; key: string }[] = yield* query;
  return found.map(({ row, held, key: pageKey }) => ({
    row: whole ? row : Object.fromEntries(shownKeys(rules, held).map((key) => [key, row[key]])),
    pageKey,
  }));
});

/** Which fields of one record the caller may see, or null if not even the record. For its history. */
export const fieldsSeen = Effect.fn("fieldsSeen")(function* (rules: Rules, id: string) {
  const { raw, reach } = yield* Sight;
  const { table } = rules;
  const [found] = yield* raw
    .select({ id: columnOf(table, "id"), held: holding(rules, reach.asker) })
    .from(table)
    .where(and(eq(columnOf(table, "id"), id), rowFilter(table, "view", reach)));
  if (!found) return null;
  return unlimited(rules, reach) ? Object.keys(getTableColumns(table)) : shownKeys(rules, found.held);
});

// Changing ---------------------------------------------------------------------------------------

export function writeGuard(raw: Reader, reach: Reach): WriteGuard {
  const rulesOn = (table: PgTable) => {
    const rules = rulesFor(table);
    return rules && !unlimited(rules, reach) ? rules : undefined;
  };
  return {
    before: (table, where) =>
      raw
        .select()
        .from(table)
        .where(and(rowFilter(table, "edit", reach), where))
        .for("update"),
    check: Effect.fn("checkFields")(function* (table, values, where) {
      const rules = rulesOn(table);
      if (!rules) return undefined;
      const keys = Object.keys(values).filter(
        (key) =>
          values[key] !== undefined && !rules.each.every((rule) => rule.edit === undefined || covers(rule.edit, key)),
      );
      if (keys.length === 0) return undefined;
      const { record } = reach;
      // An ability such as `approve` is about what the action does, and not about single fields.
      const byAbility =
        record?.name === rules.name && record.ability !== "edit" ? ne(columnOf(table, "id"), record.id) : undefined;
      const refused = keys.map((key) => sql`(${rules.allowsField(table, "edit", key, reach.asker)}) is not true`);
      const [found] = yield* raw
        .select({ id: columnOf(table, "id") })
        .from(table)
        .where(and(rowFilter(table, "edit", reach), where, byAbility, or(...refused)))
        .limit(1);
      if (!found) return undefined;
      return yield* new Forbidden({
        message: `You may not change every one of these on ${String(found.id)}: ${keys.join(", ")}`,
      });
    }),
    conceal: (table, row) => {
      const rules = rulesOn(table);
      if (!rules || rules.hideable.length === 0) return row;
      const shown = Object.fromEntries(Object.entries(row).filter(([key]) => !rules.hideable.includes(key)));
      for (const key of rules.hideable) {
        // Not enumerable, so copying the row leaves it out and does not throw.
        Object.defineProperty(shown, key, {
          enumerable: false,
          get: () => {
            throw new Error(
              `${rules.name}.${key} is hidden from some people. Read it with \`select\` of its access rules.`,
            );
          },
        });
      }
      return shown;
    },
  };
}
