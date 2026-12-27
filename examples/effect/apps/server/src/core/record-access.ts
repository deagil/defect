import { and, eq, getTableColumns, type InferSelectModel, is, or, type SQL, sql } from "drizzle-orm";
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { PgTable } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import type { Sight } from "./context.js";
import {
  type Hideable,
  refuseHidden,
  refuseHiddenFields,
  refuseWholeRow,
  type Seen,
  selectSeen,
  type SelectOptions,
} from "./field-access.js";
import { ALWAYS_SHOWN, covers, type Fields, type Reach, register, rowFilter, type Rules } from "./rules.js";
import { Forbidden, notFound } from "./failures.js";
import { paged, type PageOrder, type PageRequest } from "./paging.js";
import {
  type Asker,
  beside,
  columnOf,
  type having,
  type Key,
  type Match,
  matches,
  reaches,
  resolveWho,
  type Who,
} from "./links.js";
import { type Executor, recordTableName } from "./tracked-db.js";

type Rule<T extends PgTable> = {
  /** Whom the rule is for. With several, any of them. */
  who: Who | readonly Who[];
  /** Only records like this. */
  when?: Match<T>;
  /** Only records beside which these rows exist. */
  has?: readonly ReturnType<typeof having>[];
  /** The fields they see: `"all"`, a list, or `allExcept("bankDetails")`. */
  view: Fields<T>;
  /** The fields they may change. */
  edit?: Fields<T>;
  /** Other things they may do with the record, such as `approve`. */
  can?: readonly string[];
};

/** An action on one record. `param` is the input that holds its id. */
export type RecordAccess<P extends string = string> = { kind: "record"; rules: Rules; ability: string; param: P };
export type ListAccess = { kind: "list"; rules: Rules };
export type PermissionAccess = { kind: "permission"; name: string; everyRow: readonly PgTable[] };
/** An action for whoever has a record's secret link. The record is the link's own. */
export type LinkAccess = { kind: "link"; rules: Rules; ability: string; hash: string; expires: string | null };
/** Who may run an action. */
export type Access = "public" | PermissionAccess | RecordAccess | ListAccess | LinkAccess;

/**
 * Whoever holds this permission, through a role or a direct grant. As an action's `access`, tables
 * with rules still show only what the caller may see, unless they are listed in `everyRow`.
 */
export const permission = (name: string, options: { everyRow?: readonly PgTable[] } = {}): PermissionAccess => ({
  kind: "permission",
  name,
  everyRow: options.everyRow ?? [],
});

type AbilityOf<R> = { [K in keyof R]: R[K] extends { can: readonly (infer A)[] } ? A : never }[keyof R] & string;

/**
 * Who can see and change the rows of a table. Each rule adds access, and none takes it away.
 *
 *   export const companyAccess = defineAccess(company, {
 *     backOffice: { who: permission("companies.manage"), view: "all", edit: "all", can: ["archive"] },
 *     staff: { who: memberOf(companyStaff), view: "all" },
 *   });
 *
 * From then on `Db` and `ReadDb` leave out rows of this table that the caller may not see, in every
 * action. Paths are checked against the foreign keys here, so a wrong one stops the server.
 * @public Apps call this from their access rules.
 */
export function defineAccess<T extends PgTable, const R extends Record<string, Rule<T>>>(
  table: T,
  rules: R,
  options: {
    /** Fields no rule names. Only rules with `"all"` or `allExcept` show them. */
    unlisted?: readonly Key<T>[];
    /**
     * For rules with `linkHolder`: the column with the hash from `newLink`, and one with the time the
     * link stops working, if it does.
     */
    link?: { hash: Key<T>; expires?: Key<T> };
  } = {},
) {
  const name = recordTableName(table);
  const each = Object.entries(rules).map(([key, rule]) => {
    const who = [rule.who].flat().map((one: Who) => resolveWho(`${name}, rule ${key}`, table, one, rule.has ?? []));
    const holds = (source: PgTable, asker: Asker): SQL =>
      and(
        or(...who.map((one) => reaches(source, one, asker))),
        matches(source, rule.when ?? {}),
        ...(rule.has ?? []).map((side) => beside(source, side, asker)),
      ) ?? sql`false`;
    const { view, edit, can = [] } = rule;
    // A stranger leaves nobody to hold to account for a change.
    if (who.some((one) => one.kind === "anyone") && (edit !== undefined || can.length > 0)) {
      throw new Error(
        `${name}, rule ${key}: a rule for \`anyone\` can only show things. Give \`edit\` or \`can\` to \`signedIn\``,
      );
    }
    return { name: key, who, when: rule.when ?? {}, has: rule.has?.length ?? 0, view, edit, can, holds };
  });
  const keys = Object.keys(getTableColumns(table));
  everyFieldNamed(name, keys, each, options.unlisted ?? []);
  const either = (chosen: typeof each, source: PgTable, asker: Asker): SQL =>
    or(...chosen.map((rule) => rule.holds(source, asker))) ?? sql`false`;

  const access: Rules<AbilityOf<R>> = {
    table,
    name,
    permissions: each.flatMap(({ who }) => who.flatMap((one) => (one.kind === "permission" ? [one.name] : []))),
    // The same names, as `AbilityOf` reads them from the rules.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    abilities: each.flatMap(({ can }) => can) as unknown as AbilityOf<R>[],
    hideable: keys.filter((key) => each.some((rule) => !covers(rule.view, key))),
    each,
    allowsField: (source, ability, key, asker) =>
      either(
        each.filter((rule) => covers(rule[ability], key)),
        source,
        asker,
      ),
    allows: (source, ability, asker) => {
      const permits = (rule: (typeof each)[number]) =>
        ability === "view" || (ability === "edit" ? rule.edit !== undefined : rule.can.includes(ability));
      return either(each.filter(permits), source, asker);
    },
  };
  register(access);
  const { link } = options;
  const usesLink = each.some(({ who }) => who.some((one) => one.kind === "linkHolder"));
  if (usesLink !== (link !== undefined)) {
    throw new Error(`${name}: a rule for \`linkHolder\` and the \`link\` option need each other`);
  }
  const on =
    (ability: string) =>
    <const P extends string>(param: P): RecordAccess<P> => ({ kind: "record", rules: access, ability, param });
  const list: ListAccess = { kind: "list", rules: access };

  function select(query: SelectOptions & { everyField: true }): Rows<InferSelectModel<T>>;
  function select(query?: SelectOptions): Rows<Seen<T, Hideable<T, R>>>;
  function select(query: SelectOptions = {}): unknown {
    return Effect.map(selectSeen(access, query), (found) => found.map(({ row }) => row));
  }

  const page = Effect.fnUntraced(function* ({ by, where, ...request }: PageOptions) {
    const { rows, nextCursor } = yield* paged(request, by, (parts) => selectSeen(access, { where }, parts));
    // Without the fields that `selectSeen` left out, which is what `Seen` says.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return { rows: rows.map(({ row }) => row) as Seen<T, Hideable<T, R>>[], nextCursor };
  });

  return {
    ...access,
    /** For an action that reads one record. `param` is the input holding its id. */
    view: on("view"),
    /** For an action that changes one record. */
    edit: on("edit"),
    /** For an action that needs an ability the rules name in `can`. */
    can: <const P extends string>(ability: AbilityOf<R>, param: P): RecordAccess<P> => on(ability)(param),
    /**
     * For an action run from a secret link, without signing in. Get the record's id with
     * `yield* CurrentLink`. The secret comes in the `x-defect-link` header, so it is in no URL and no log.
     */
    byLink: (ability: AbilityOf<R> | "view" | "edit"): LinkAccess => {
      if (!link) throw new Error(`${name}: byLink needs the \`link\` option`);
      return { kind: "link", rules: access, ability, hash: link.hash, expires: link.expires ?? null };
    },
    /**
     * For an action that lists records. Anyone signed in may call it, and sees what the rules show them.
     * For a list that strangers read too, use `access: "public"` with a rule for `anyone`.
     */
    list,
    /**
     * The rows the caller may see, each without the fields they may not. A field that some rule hides
     * is optional in the type. Filtering or sorting by such a field leaves out rows where it is hidden.
     */
    select,
    /**
     * One page of the same rows: `page({ ...input, where, by: descending(invoices.id) })`, for an action
     * with `pageInput` and `pageOutput`.
     */
    page,
  };
}

type PageOptions = PageRequest & { by: PageOrder; where?: SQL | undefined };
type Rows<A> = Effect.Effect<A[], EffectDrizzleQueryError, Sight>;

/**
 * Once a rule names fields, every field must be named somewhere. So a new column stops the server
 * until someone has said who may see it.
 */
function everyFieldNamed(
  table: string,
  keys: readonly string[],
  rules: readonly { view: Fields<PgTable> }[],
  unlisted: readonly string[],
): void {
  const lists = rules.flatMap(({ view }) => (view === "all" ? [] : ["allExcept" in view ? view.allExcept : view]));
  if (lists.length === 0) return;
  const decided = new Set([...lists.flat(), ...unlisted, ...ALWAYS_SHOWN]);
  const undecided = keys.filter((key) => !decided.has(key));
  if (undecided.length > 0) {
    throw new Error(
      `${table}: no rule says who can see ${undecided.join(", ")}. Add each to a rule's \`view\`, or to ` +
        '`unlisted` if only rules with "all" or `allExcept` should show it.',
    );
  }
}

type Method = (...args: unknown[]) => unknown;

function call(target: object, name: string, ...args: unknown[]): object {
  const method: unknown = Reflect.get(target, name);
  if (typeof method !== "function") throw new Error(`the query has no ${name}()`);
  const result: unknown = Reflect.apply(method, target, args);
  if (typeof result !== "object" || result === null) throw new Error(`${name}() did not return a query`);
  return result;
}

// These return rows of a table whatever its filter says.
const UNSAFE_JOINS = ["rightJoin", "fullJoin", "crossJoin", "leftJoinLateral", "innerJoinLateral", "crossJoinLateral"];

/** What people may not see must not be in the answer, nor decide which rows are in it or their order. */
const CLAUSES = ["where", "orderBy", "groupBy", "having"];

function limitQuery(query: object, source: unknown, wholeRows: boolean, reach: Reach): object {
  if (wholeRows) refuseWholeRow(source, reach);
  const filter = rowFilter(source, "view", reach);
  for (const name of CLAUSES) {
    const clause: Method = Reflect.get(query, name).bind(query);
    Reflect.set(query, name, (...parts: unknown[]) => {
      if (parts.some((part) => typeof part === "function")) throw new Error(`pass ${name} a value, not a function`);
      refuseHidden(parts, reach);
      return clause(...parts);
    });
    if (name === "where" && filter) {
      Reflect.set(query, name, (condition: SQL | undefined) => {
        refuseHidden(condition, reach);
        return clause(and(filter, condition));
      });
      clause(filter);
    }
  }
  for (const name of ["leftJoin", "innerJoin"]) {
    const join: Method = Reflect.get(query, name).bind(query);
    Reflect.set(query, name, (other: unknown, on: SQL | undefined) => {
      if (wholeRows) refuseWholeRow(other, reach);
      refuseHidden(on, reach);
      return join(other, and(rowFilter(other, "view", reach), on));
    });
  }
  for (const name of UNSAFE_JOINS) {
    const join: Method = Reflect.get(query, name).bind(query);
    Reflect.set(query, name, (other: unknown, ...rest: unknown[]) => {
      if (filter || rowFilter(other, "view", reach)) {
        throw new Error(`${name} cannot be limited to the rows a caller may see. Use innerJoin or leftJoin.`);
      }
      return join(other, ...rest);
    });
  }
  return query;
}

/** The transaction, showing only the rows this caller may see, and changing only those they may edit. */
export function limitRows(tx: Executor, reach: Reach): Executor {
  const limited = {
    select: (...fields: unknown[]) => {
      refuseHiddenFields(fields[0], reach);
      const builder = call(tx, "select", ...fields);
      return {
        from: (source: unknown) => limitQuery(call(builder, "from", source), source, fields[0] === undefined, reach),
      };
    },
    // Who may create a record is up to the action's own `access`.
    insert: (table: unknown) => {
      const builder = call(tx, "insert", table);
      return {
        values: (rows: object | object[]) => {
          for (const row of [rows].flat()) refuseHidden(Object.values(row), reach);
          return call(builder, "values", rows);
        },
      };
    },
    update: (table: unknown) => ({
      set: (values: object) => {
        // Copying a hidden field into another would show it. Changing it in place does not.
        for (const [key, value] of Object.entries(values)) {
          refuseHidden(value, reach, is(table, PgTable) ? { table, key } : undefined);
        }
        const query = call(call(tx, "update", table), "set", values);
        return { where: (condition: SQL | undefined) => changing(query, table, condition) };
      },
    }),
    delete: (table: unknown) => {
      const query = call(tx, "delete", table);
      return { where: (condition: SQL | undefined) => changing(query, table, condition) };
    },
  };
  const changing = (query: object, table: unknown, condition: SQL | undefined) => {
    refuseHidden(condition, reach);
    return call(query, "where", and(rowFilter(table, "edit", reach), condition));
  };
  // The same methods with the same results. Raw SQL is left out, since it cannot be limited.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return limited as unknown as Executor;
}

/** Lets the call go on only if the rules allow it. A record the caller cannot see does not exist to them. */
export const checkRecord = Effect.fn("checkRecord")(function* (
  tx: Executor,
  rules: Rules,
  ability: string,
  id: string,
  asker: Asker,
) {
  const { table } = rules;
  const row = () => tx.select({ id: columnOf(table, "id") }).from(table);
  const isIt = eq(columnOf(table, "id"), id);
  const [seen] = yield* row().where(and(isIt, rules.allows(table, "view", asker)));
  if (!seen) return yield* notFound(rules.name, id);
  if (ability !== "view") {
    const [allowed] = yield* row().where(and(isIt, rules.allows(table, ability, asker)));
    if (!allowed) return yield* new Forbidden({ message: `You can see ${id} but not ${ability} it` });
  }
  return { name: rules.name, ability, id };
});
