import { and, eq, is, or, type SQL, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { Forbidden, notFound } from "./failures.js";
import {
  type Asker,
  beside,
  columnOf,
  type having,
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
  view: "all";
  edit?: "all";
  /** Other things they may do with the record, such as `approve`. */
  can?: readonly string[];
};

/** The rules of one table. `A` is every ability its rules name. */
export type Rules<A extends string = string> = {
  table: PgTable;
  name: string;
  permissions: readonly string[];
  abilities: readonly A[];
  /** The condition on a row of `source`, which is the table or an alias of it. */
  allows: (source: PgTable, ability: string, asker: Asker) => SQL;
};

/** An action on one record. `param` is the input that holds its id. */
export type RecordAccess<P extends string = string> = { kind: "record"; rules: Rules; ability: string; param: P };
export type ListAccess = { kind: "list"; rules: Rules };
export type PermissionAccess = { kind: "permission"; name: string; everyRow: readonly PgTable[] };
/** Who may run an action. */
export type Access = "public" | PermissionAccess | RecordAccess | ListAccess;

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

// By name, since an alias of a table is another object.
const ruled = new Map<string, Rules>();

/** The table's own name, also when `source` is an alias of it. */
function originalName(source: PgTable): string {
  const name: unknown = Reflect.get(source, Symbol.for("drizzle:OriginalName"));
  const schema: unknown = Reflect.get(source, Symbol.for("drizzle:Schema"));
  return typeof schema === "string" ? `${schema}.${String(name)}` : String(name);
}

export const rulesFor = (source: PgTable): Rules | undefined => ruled.get(originalName(source));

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
export function defineAccess<T extends PgTable, const R extends Record<string, Rule<T>>>(table: T, rules: R) {
  const name = recordTableName(table);
  const resolved = Object.entries(rules).map(([key, rule]) => ({
    rule,
    who: [rule.who].flat().map((who: Who) => resolveWho(`${name}, rule ${key}`, table, who, rule.has ?? [])),
  }));
  const abilities = resolved.flatMap(({ rule }) => rule.can ?? []);
  const permits = (rule: Rule<T>, ability: string) =>
    ability === "view" || (ability === "edit" ? rule.edit !== undefined : (rule.can?.includes(ability) ?? false));

  const access: Rules<AbilityOf<R>> = {
    table,
    name,
    permissions: resolved.flatMap(({ who }) => who.flatMap((each) => (each.kind === "permission" ? [each.name] : []))),
    // The same names, as `AbilityOf` reads them from the rules.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    abilities: abilities as unknown as AbilityOf<R>[],
    allows: (source, ability, asker) => {
      const conditions = resolved
        .filter(({ rule }) => permits(rule, ability))
        .map(({ rule, who }) =>
          and(
            or(...who.map((each) => reaches(source, each, asker))),
            matches(source, rule.when ?? {}),
            ...(rule.has ?? []).map((side) => beside(source, side, asker)),
          ),
        );
      return or(...conditions) ?? sql`false`;
    },
  };
  ruled.set(name, access);
  const on =
    (ability: string) =>
    <const P extends string>(param: P): RecordAccess<P> => ({ kind: "record", rules: access, ability, param });
  const list: ListAccess = { kind: "list", rules: access };
  return {
    ...access,
    /** For an action that reads one record. `param` is the input holding its id. */
    view: on("view"),
    /** For an action that changes one record. */
    edit: on("edit"),
    /** For an action that needs an ability the rules name in `can`. */
    can: <const P extends string>(ability: AbilityOf<R>, param: P): RecordAccess<P> => on(ability)(param),
    /** For an action that lists records. Anyone signed in may call it, and sees what the rules show them. */
    list,
  };
}

/** What one call may touch, beyond the rules. */
export type Reach = {
  asker: Asker;
  /** The record the runner has already let the caller act on. */
  record?: { rules: Rules; id: string };
  everyRow: readonly PgTable[];
};

function rowFilter(source: unknown, ability: "view" | "edit", reach: Reach): SQL | undefined {
  if (!is(source, PgTable)) return undefined;
  const rules = rulesFor(source);
  if (!rules || reach.everyRow.some((table) => recordTableName(table) === rules.name)) return undefined;
  const visible = rules.allows(source, "view", reach.asker);
  const allowed = ability === "view" ? visible : and(visible, rules.allows(source, ability, reach.asker));
  const { record } = reach;
  return record?.rules.name === rules.name ? or(eq(columnOf(source, "id"), record.id), allowed) : allowed;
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

function limitQuery(query: object, source: unknown, reach: Reach): object {
  const filter = rowFilter(source, "view", reach);
  if (filter) {
    const where: Method = Reflect.get(query, "where").bind(query);
    Reflect.set(query, "where", (condition: SQL | undefined) => where(and(filter, condition)));
    where(filter);
  }
  for (const name of ["leftJoin", "innerJoin"]) {
    const join: Method = Reflect.get(query, name).bind(query);
    Reflect.set(query, name, (other: unknown, on: SQL | undefined) =>
      join(other, and(rowFilter(other, "view", reach), on)),
    );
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
      const builder = call(tx, "select", ...fields);
      return { from: (source: unknown) => limitQuery(call(builder, "from", source), source, reach) };
    },
    // Who may create a record is up to the action's own `access`.
    insert: tx.insert.bind(tx),
    update: (table: unknown) => ({
      set: (values: unknown) => {
        const query = call(call(tx, "update", table), "set", values);
        return {
          where: (condition: SQL | undefined) => call(query, "where", and(rowFilter(table, "edit", reach), condition)),
        };
      },
    }),
    delete: (table: unknown) => {
      const query = call(tx, "delete", table);
      return {
        where: (condition: SQL | undefined) => call(query, "where", and(rowFilter(table, "edit", reach), condition)),
      };
    },
  };
  // The same methods with the same results. Raw SQL is left out, since it cannot be limited.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return limited as unknown as Executor;
}

/** Lets the call go on only if the rules allow it. A record the caller cannot see does not exist to them. */
export const checkRecord = Effect.fn("checkRecord")(function* (
  tx: Executor,
  access: RecordAccess,
  input: unknown,
  asker: Asker,
) {
  const { rules, ability, param } = access;
  const id = String(typeof input === "object" && input !== null ? Reflect.get(input, param) : "");
  const { table } = rules;
  const row = () => tx.select({ id: columnOf(table, "id") }).from(table);
  const isIt = eq(columnOf(table, "id"), id);
  const [seen] = yield* row().where(and(isIt, rules.allows(table, "view", asker)));
  if (!seen) return yield* notFound(rules.name, id);
  if (ability !== "view") {
    const [allowed] = yield* row().where(and(isIt, rules.allows(table, ability, asker)));
    if (!allowed) return yield* new Forbidden({ message: `You can see ${id} but not ${ability} it` });
  }
  return { rules, id };
});
