import { and, eq, is, or, type SQL } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { type Asker, columnOf, type Key, type Who } from "./links.js";
import { recordTableName } from "./tracked-db.js";

// What an access rule is made of, and which rules a table has. `defineAccess` makes them.

/** The fields a rule leaves out of a table, by property name. */
export type AllExcept<K extends string> = { readonly allExcept: readonly K[] };
export type Fields<T extends PgTable> = "all" | readonly Key<T>[] | AllExcept<Key<T>>;

/**
 * Every field but these: `view: allExcept("bankDetails")`.
 * @public Apps call this from their access rules.
 */
export const allExcept = <const K extends string>(...keys: K[]): AllExcept<K> => ({ allExcept: keys });

/** A record's own identity is never hidden from someone who may see the record. */
// dstack:multi-tenant
export type AlwaysShown = "id" | "orgId";
export const ALWAYS_SHOWN: readonly string[] = ["id", "orgId"];
// dstack:end multi-tenant
// dstack:single-tenant
// export type AlwaysShown = "id";
// export const ALWAYS_SHOWN: readonly string[] = ["id"];
// dstack:end single-tenant

export function covers(fields: "all" | readonly string[] | AllExcept<string> | undefined, key: string): boolean {
  if (fields === undefined) return false;
  if (ALWAYS_SHOWN.includes(key) || fields === "all") return true;
  return "allExcept" in fields ? !fields.allExcept.includes(key) : fields.includes(key);
}

/** The rules of one table. `A` is every ability its rules name. */
export type Rules<A extends string = string> = {
  table: PgTable;
  name: string;
  permissions: readonly string[];
  abilities: readonly A[];
  /** Fields that at least one rule leaves out of `view`. */
  hideable: readonly string[];
  each: readonly {
    name: string;
    who: readonly Who[];
    when: object;
    has: number;
    view: Fields<PgTable>;
    edit: Fields<PgTable> | undefined;
    can: readonly string[];
    holds: (source: PgTable, asker: Asker) => SQL;
  }[];
  /** The condition under which a rule lets them see or change this field. */
  allowsField: (source: PgTable, ability: "view" | "edit", key: string, asker: Asker) => SQL;
  /** The condition on a row of `source`, which is the table or an alias of it. */
  allows: (source: PgTable, ability: string, asker: Asker) => SQL;
};

// By name, since an alias of a table is another object.
const ruled = new Map<string, Rules>();

/** The table's own name, also when `source` is an alias of it. */
function originalName(source: PgTable): string {
  const name: unknown = Reflect.get(source, Symbol.for("drizzle:OriginalName"));
  const schema: unknown = Reflect.get(source, Symbol.for("drizzle:Schema"));
  return typeof schema === "string" ? `${schema}.${String(name)}` : String(name);
}

/** Makes the rules known, so that every query on the table applies them. */
export const register = (rules: Rules): void => void ruled.set(rules.name, rules);

export const rulesFor = (source: PgTable): Rules | undefined => ruled.get(originalName(source));

/** What one call may touch, beyond the rules. */
export type Reach = {
  asker: Asker;
  /** The record the runner has already let the caller act on. */
  record?: { name: string; ability: string; id: string };
  everyRow: readonly PgTable[];
};

/** Whether this action was declared to read past the rules of the table. */
export const unlimited = (rules: Rules, reach: Reach): boolean =>
  reach.everyRow.some((table) => recordTableName(table) === rules.name);

export function rowFilter(source: unknown, ability: "view" | "edit", reach: Reach): SQL | undefined {
  if (!is(source, PgTable)) return undefined;
  const rules = rulesFor(source);
  if (!rules || unlimited(rules, reach)) return undefined;
  const visible = rules.allows(source, "view", reach.asker);
  const allowed = ability === "view" ? visible : and(visible, rules.allows(source, ability, reach.asker));
  const { record } = reach;
  return record?.name === rules.name ? or(eq(columnOf(source, "id"), record.id), allowed) : allowed;
}
