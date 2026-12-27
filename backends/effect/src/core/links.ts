import { and, eq, getTableColumns, inArray, type InferSelectModel, isNull, ne, type SQL, sql } from "drizzle-orm";
import { alias, getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import { permissionGrants, rolePermission, user, userRole } from "../db/platform-schema.js";
import { originalName, recordTableName } from "./tracked-db.js";

// How an access rule says who it is for: a path of tables from the person to the record.

type Row<T extends PgTable> = InferSelectModel<T>;
export type Key<T extends PgTable> = keyof Row<T> & string;
type Keys<T extends PgTable> = Key<T> | readonly [Key<T>, ...Key<T>[]];

/** Says that a column such as `endedAt` was thought about and does not matter: `where: { endedAt: anything }`. */
export const anything = { anything: true } as const;

/** What some columns must hold: a value, one of several, or anything but one. */
export type Match<T extends PgTable> = {
  [K in Key<T>]?: Row<T>[K] | { in: readonly Row<T>[K][] } | { not: Row<T>[K] } | typeof anything;
};

type Side = { table: PgTable; on: Record<string, string>; where: object };
/** A column of an earlier step, for "the same company as before". */
type Same = { step: Step; column: string };
type Step = {
  table: PgTable;
  from: readonly string[];
  to: readonly string[];
  where: object;
  also: readonly Side[];
  same: Record<string, Same>;
};
export type Link<T extends PgTable = PgTable> = Step & { of: T };

/** Whom a rule is for. */
export type Who =
  | { kind: "linked"; steps: readonly Step[]; at: readonly string[] }
  | { kind: "member"; table: PgTable; where: object }
  | { kind: "permission"; name: string }
  | { kind: "anyone" }
  | { kind: "signedIn" }
  | { kind: "linkHolder" };

const list = (keys: string | readonly string[]): readonly string[] => (typeof keys === "string" ? [keys] : keys);

/** One step of a path: rows of `table` join what came before (`from`) to what comes next (`to`). */
export const link = <T extends PgTable>(
  table: T,
  spec: {
    from: Keys<T>;
    to: Keys<T>;
    where?: Match<T>;
    /** Rows of other tables that must exist beside this one. */
    also?: readonly Side[];
    /** Columns that must equal one of an earlier step. Without it, a path can wander to someone else's record. */
    same?: { [K in Key<T>]?: Same };
  },
): Link<T> => ({
  of: table,
  table,
  from: list(spec.from),
  to: list(spec.to),
  where: spec.where ?? {},
  also: spec.also ?? [],
  same: Object.fromEntries(Object.entries(spec.same ?? {}).flatMap(([key, value]) => (value ? [[key, value]] : []))),
});

/**
 * For `same`: this column of an earlier step.
 * @public Apps call this from their access rules.
 */
export const from = <T extends PgTable>(step: Link<T>, column: Key<T>): Same => ({ step, column });

/**
 * A row of another table that must exist beside one of `beside`. `on` is `{ itsColumn: "ourColumn" }`.
 * @public Apps call this from their access rules.
 */
export const having = <S extends PgTable, T extends PgTable>(
  table: S,
  _beside: T,
  on: { [K in Key<S>]?: Key<T> },
  where: Match<S> = {},
): Side => ({
  table,
  on: Object.fromEntries(
    Object.entries(on).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])),
  ),
  where,
});

/**
 * The person, through each step, to the record. `at` is the record's column where the path arrives.
 * @public Apps call this from their access rules.
 */
export const linked = (steps: readonly Step[], at: string | readonly string[] = "id"): Who => ({
  kind: "linked",
  steps,
  at: list(at),
});

/**
 * Whoever this column of the record names.
 * @public Apps call this from their access rules.
 */
export const owner = (column: string): Who => linked([], column);

/**
 * People listed for the record in `table`, such as a company's staff. Its foreign keys say which
 * column is the person and which the record. If it has several of either, write the `link` yourself.
 * @public Apps call this from their access rules.
 */
export const memberOf = <T extends PgTable>(table: T, where: Match<T> = {}): Who => ({ kind: "member", table, where });

/**
 * Everyone, signed in or not. Such a rule can only show things, so it takes no `edit` and no `can`.
 * @public Apps call this from their access rules.
 */
export const anyone: Who = { kind: "anyone" };

/**
 * Everyone signed in.
 * @public Apps call this from their access rules.
 */
export const signedIn: Who = { kind: "signedIn" };

/**
 * Whoever has the record's secret link, signed in or not. The rules need `link` as well, which names
 * the column that holds its hash.
 * @public Apps call this from their access rules.
 */
export const linkHolder: Who = { kind: "linkHolder" };

/** Who is asking. A workflow or webhook is not a person: it has fixed permissions and no links. */
export type Asker = {
  id: string | null;
  grants: readonly string[] | undefined;
  /** The record whose secret link they came with. */
  link?: { table: string; id: string } | undefined;
  // defect:multi-tenant
  orgId: string | null;
  // defect:end multi-tenant
};

const never = sql`false`;

export function columnOf(table: PgTable, key: string): PgColumn {
  const columns: Record<string, PgColumn> = getTableColumns(table);
  const column = columns[key];
  if (!column) throw new Error(`${recordTableName(table)} has no column ${key}`);
  return column;
}

export const matches = (table: PgTable, where: object): SQL | undefined =>
  and(
    ...Object.entries(where).map(([key, value]: [string, unknown]) => {
      const column = columnOf(table, key);
      if (value === null) return isNull(column);
      if (typeof value !== "object" || value instanceof Date) return eq(column, value);
      if ("in" in value && Array.isArray(value.in)) return inArray(column, value.in);
      if ("not" in value) return value.not === null ? sql`${column} is not null` : ne(column, value.not);
      return undefined;
    }),
  );

// defect:multi-tenant
/** Every step stays in the caller's organisation. */
const inOrg = (table: PgTable, asker: Asker): SQL | undefined => {
  if (!("orgId" in getTableColumns(table))) return undefined;
  return asker.orgId === null ? never : eq(columnOf(table, "orgId"), asker.orgId);
};
// defect:end multi-tenant
// defect:single-tenant
// /** Nothing to limit: the app serves everyone from one set of rows. */
// const inOrg = (_table: PgTable, _asker: Asker): SQL | undefined => undefined;
// defect:end single-tenant

/** Hands out names, so that a table can appear twice in one path. */
type Names = () => string;
const naming = (): Names => {
  let count = 0;
  return () => {
    count += 1;
    return `rule_${count}`;
  };
};

const named = (table: PgTable, as: PgTable) => sql`${table} ${sql.identifier(getTableConfig(as).name)}`;

export function beside(table: PgTable, side: Side, asker: Asker, name: Names = naming()): SQL {
  const other = alias(side.table, `${name()}_side`);
  const joined = Object.entries(side.on).map(([theirs, ours]) => eq(columnOf(other, theirs), columnOf(table, ours)));
  const where = and(inOrg(other, asker), matches(other, side.where), ...joined);
  return sql`exists (select 1 from ${named(side.table, other)} where ${where})`;
}

function holds(name: string, asker: Asker): SQL {
  if (asker.grants) return asker.grants.includes(name) ? sql`true` : never;
  if (asker.id === null) return never;
  const viaRole = and(
    eq(userRole.roleId, rolePermission.roleId),
    eq(userRole.userId, asker.id),
    eq(rolePermission.permission, name),
    inOrg(userRole, asker),
  );
  const direct = and(
    eq(permissionGrants.actorId, asker.id),
    eq(permissionGrants.permission, name),
    inOrg(permissionGrants, asker),
  );
  return sql`(exists (select 1 from ${userRole}, ${rolePermission} where ${viaRole}) or exists (select 1 from ${permissionGrants} where ${direct}))`;
}

/** The condition on `record` under which this is who is asking. */
export function reaches(record: PgTable, who: Who, asker: Asker): SQL {
  if (who.kind === "anyone") return sql`true`;
  if (who.kind === "permission") return holds(who.name, asker);
  if (who.kind === "linkHolder") {
    const { link: held } = asker;
    return held && held.table === originalName(record) ? eq(columnOf(record, "id"), held.id) : never;
  }
  if (asker.grants || asker.id === null) return never;
  if (who.kind === "signedIn") return sql`true`;
  if (who.kind === "member") throw new Error("memberOf is resolved by defineAccess");
  const person = asker.id;
  const { steps, at } = who;
  if (steps.length === 0) return eq(columnOf(record, at[0] ?? "id"), person);

  const name = naming();
  const joined = steps.map((step) => ({ step, as: alias(step.table, name()) }));
  const conditions = joined.flatMap(({ step, as }, index) => {
    const before = joined[index - 1];
    return [
      inOrg(as, asker),
      matches(as, step.where),
      ...step.from.map((key, column) =>
        eq(columnOf(as, key), before ? columnOf(before.as, before.step.to[column] ?? "") : person),
      ),
      ...Object.entries(step.same).map(([key, { step: earlier, column }]) => {
        const found = joined.find((each) => each.step === earlier);
        if (!found) throw new Error("`same` names a step that is not in the path");
        return eq(columnOf(as, key), columnOf(found.as, column));
      }),
      ...step.also.map((side) => beside(as, side, asker, name)),
    ];
  });
  const last = joined.at(-1);
  const arrives = at.map((key, column) =>
    last ? eq(columnOf(last.as, last.step.to[column] ?? ""), columnOf(record, key)) : undefined,
  );
  const tables = joined.map(({ step, as }) => named(step.table, as));
  return sql`exists (select 1 from ${sql.join(tables, sql`, `)} where ${and(...conditions, ...arrives)})`;
}

// Checks made when the app starts ----------------------------------------------------------------

/** What a column stands for: itself, and what its foreign keys point at. */
function means(table: PgTable, key: string): Set<string> {
  const { name } = columnOf(table, key);
  const out = new Set([`${recordTableName(table)}.${name}`]);
  for (const foreignKey of getTableConfig(table).foreignKeys) {
    const { columns, foreignColumns, foreignTable } = foreignKey.reference();
    for (const [index, column] of columns.entries()) {
      const target = foreignColumns[index];
      if (column.name === name && target) out.add(`${recordTableName(foreignTable)}.${target.name}`);
    }
  }
  return out;
}

type End = { table: PgTable; key: string };
const show = ({ table, key }: End) => `${recordTableName(table)}.${key}`;

/** Two columns may be joined only if they stand for the same thing. */
function sameThing(rule: string, left: End, right: End): void {
  const meanings = means(left.table, left.key);
  if ([...means(right.table, right.key)].some((each) => meanings.has(each))) return;
  throw new Error(`${rule}: ${show(left)} and ${show(right)} are different things. Is a column swapped?`);
}

const ENDINGS = /^(ended|deleted|revoked|archived|expires|expired|left|removed|cancelled|canceled)(At|On)$/;

/** A link that has ended still exists as a row, and would still let the person in. */
function endingsConsidered(rule: string, table: PgTable, where: object): void {
  for (const key of Object.keys(getTableColumns(table))) {
    if (!ENDINGS.test(key) || key in where) continue;
    throw new Error(
      `${rule}: ${show({ table, key })} is not mentioned, so a link that has ended still counts. ` +
        `Add ${key}: null to \`where\`, or ${key}: anything if that is right.`,
    );
  }
}

function checkSide(rule: string, table: PgTable, side: Side): void {
  endingsConsidered(rule, side.table, side.where);
  if (Object.keys(side.on).length === 0) throw new Error(`${rule}: \`having\` needs a column to join on`);
  for (const [theirs, ours] of Object.entries(side.on)) {
    sameThing(rule, { table: side.table, key: theirs }, { table, key: ours });
  }
}

function onlyColumn(rule: string, table: PgTable, target: string): string {
  const found = Object.keys(getTableColumns(table)).filter((key) => means(table, key).has(target));
  if (found.length === 1 && found[0]) return found[0];
  const count = found.length === 0 ? "no column" : `${found.length} columns`;
  throw new Error(`${rule}: ${recordTableName(table)} has ${count} pointing at ${target}. Use \`link\` and name them.`);
}

/** Turns `memberOf` into its link, and refuses a path that joins different things. Follows foreign keys. */
export function resolveWho(rule: string, record: PgTable, who: Who, sides: readonly Side[]): Who {
  for (const side of sides) checkSide(rule, record, side);
  if (who.kind === "member") {
    const { table, where } = who;
    const step = {
      table,
      where,
      from: [onlyColumn(rule, table, `${recordTableName(user)}.id`)],
      to: [onlyColumn(rule, table, `${recordTableName(record)}.id`)],
      also: [],
      same: {},
    };
    return resolveWho(rule, record, { kind: "linked", steps: [step], at: ["id"] }, []);
  }
  if (who.kind !== "linked") return who;

  let before: { table: PgTable; to: readonly string[] } = { table: user, to: ["id"] };
  for (const [index, step] of who.steps.entries()) {
    joins(rule, before, { table: step.table, keys: step.from });
    endingsConsidered(rule, step.table, step.where);
    for (const [key, { step: earlier, column }] of Object.entries(step.same)) {
      if (!who.steps.slice(0, index).includes(earlier)) {
        throw new Error(`${rule}: \`same\` must name an earlier step of the path`);
      }
      sameThing(rule, { table: earlier.table, key: column }, { table: step.table, key });
    }
    for (const side of step.also) checkSide(rule, step.table, side);
    before = step;
  }
  joins(rule, before, { table: record, keys: who.at });
  return who;
}

function joins(
  rule: string,
  before: { table: PgTable; to: readonly string[] },
  next: { table: PgTable; keys: readonly string[] },
): void {
  if (before.to.length !== next.keys.length) {
    throw new Error(
      `${rule}: ${recordTableName(before.table)} and ${recordTableName(next.table)} join on different numbers of columns`,
    );
  }
  for (const [index, key] of next.keys.entries()) {
    sameThing(rule, { table: before.table, key: before.to[index] ?? "" }, { table: next.table, key });
  }
}
