import { and, Column, eq, getColumns, is, SQL, sql, Subquery, View } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import type { organization } from "better-auth/plugins/organization";
import type pg from "pg";
import { member, organisation, permission, user } from "../db/platform-schema.js";
import type { RoleSeed } from "../roles.js";
import { ADMIN_ROLE, seedRoles } from "./access.js";

/**
 * Keeps organisations apart. Every row an app stores belongs to one organisation, in its `org_id`
 * column, and `ctx.db` is limited to the caller's: `scopeToOrg` adds the filter to every query and
 * the id to every insert, so a handler neither writes them nor can forget them.
 */

type Queries = { select: unknown; insert: unknown; update: unknown; delete: unknown };
type Method = (...args: unknown[]) => unknown;
type Row = Record<string, unknown>;

const NO_ORG = "This call belongs to no organisation, so it cannot use ctx.db on an organisation's tables";

function call(target: object, name: string, ...args: unknown[]): object {
  const method: unknown = Reflect.get(target, name);
  if (typeof method !== "function") throw new Error(`the query has no ${name}()`);
  const result: unknown = Reflect.apply(method, target, args);
  if (typeof result !== "object" || result === null) throw new Error(`${name}() did not return a query`);
  return result;
}

/** The condition that limits a table to one organisation. Fails for a table it cannot limit. */
function orgFilter(source: unknown, orgId: string | null): SQL | undefined {
  // Built with ctx.db, so its own tables are limited already.
  if (is(source, Subquery)) return undefined;
  if (!is(source, PgTable) && !is(source, View)) throw new Error("ctx.db reads tables, views and subqueries only");
  // The one list every organisation shares.
  if (source === permission) return undefined;
  if (orgId === null) throw new Error(NO_ORG);
  if (source === organisation) return eq(organisation.id, orgId);
  // People can belong to several organisations. Only this one's members can be seen.
  if (source === user) {
    return sql`exists (select 1 from ${member} where ${member.userId} = ${user.id} and ${member.orgId} = ${orgId})`;
  }
  const column: unknown = Reflect.get(getColumns(source), "orgId");
  if (!is(column, Column)) throw new Error("ctx.db cannot limit this table to an organisation: it has no org_id");
  return eq(column, orgId);
}

// These return rows of the other table whatever the filter says, so they cannot be limited safely.
const UNSAFE_JOINS = ["rightJoin", "fullJoin", "crossJoin", "leftJoinLateral", "innerJoinLateral", "crossJoinLateral"];

function limitQuery(query: object, source: unknown, orgId: string | null): object {
  const filter = orgFilter(source, orgId);
  const where: Method = Reflect.get(query, "where").bind(query);
  Reflect.set(query, "where", (condition: SQL | undefined) => where(and(filter, condition)));
  if (filter) where(filter);
  for (const name of ["leftJoin", "innerJoin"]) {
    const join: Method = Reflect.get(query, name).bind(query);
    Reflect.set(query, name, (other: unknown, on: SQL | undefined) => {
      if (!is(on, SQL)) throw new Error(`${name} needs a condition`);
      return join(other, and(orgFilter(other, orgId), on));
    });
  }
  for (const name of UNSAFE_JOINS) {
    Reflect.set(query, name, () => {
      throw new Error(`ctx.db has no ${name}. Use innerJoin or leftJoin, which it can limit to the organisation.`);
    });
  }
  return query;
}

function writable(table: unknown, orgId: string | null): asserts table is PgTable {
  if (orgId === null) throw new Error(NO_ORG);
  if (!is(table, PgTable)) throw new Error("ctx.db writes to tables only");
  if (!("orgId" in getColumns(table))) throw new Error(`${getTableConfig(table).name} has no org_id`);
}

function owned(row: Row, orgId: string | null): Row {
  if (row.orgId !== undefined && row.orgId !== orgId)
    throw new Error("ctx.db writes to the caller's organisation only");
  return { ...row, orgId };
}

/** A transaction limited to one organisation, or with `null`, to none of any organisation's rows. */
export function scopeToOrg<D extends Queries>(tx: D, orgId: string | null): D {
  const scoped = {
    select: (...fields: unknown[]) => {
      const builder = call(tx, "select", ...fields);
      return { from: (source: unknown) => limitQuery(call(builder, "from", source), source, orgId) };
    },
    insert: (table: unknown) => {
      writable(table, orgId);
      const builder = call(tx, "insert", table);
      return {
        values: (rows: Row | Row[]) =>
          call(builder, "values", Array.isArray(rows) ? rows.map((row) => owned(row, orgId)) : owned(rows, orgId)),
      };
    },
    update: (table: unknown) => {
      writable(table, orgId);
      const builder = call(tx, "update", table);
      return {
        set: (values: Row) => {
          if ("orgId" in values) throw new Error("a row cannot move to another organisation");
          const query = call(builder, "set", values);
          return {
            where: (condition: SQL | undefined) => call(query, "where", and(orgFilter(table, orgId), condition)),
          };
        },
      };
    },
    delete: (table: unknown) => {
      writable(table, orgId);
      const query = call(tx, "delete", table);
      return { where: (condition: SQL | undefined) => call(query, "where", and(orgFilter(table, orgId), condition)) };
    },
  };
  // The same four methods with the same results. ctx.db offers no others.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return scoped as unknown as D;
}

/**
 * The organisation a person is acting in, or null. The `x-dstack-org` header names one, then the
 * session's active organisation, then the only one they belong to. Always checked against `member`,
 * so naming someone else's organisation gives null.
 */
export async function resolveOrg(
  pool: pg.Pool,
  userId: string | null,
  requested: string | null,
): Promise<string | null> {
  if (!userId) return null;
  const { rows } = await pool.query<{ org_id: string }>(
    "SELECT org_id FROM auth.member WHERE user_id = $1 AND ($2::text IS NULL OR org_id = $2) LIMIT 2",
    [userId, requested],
  );
  return rows.length === 1 ? (rows[0]?.org_id ?? null) : null;
}

/** better-auth routes that change members outside the actions, and so without a permission or a log. */
export const CLOSED_AUTH_PATHS = [
  "/organization/add-member",
  "/organization/cancel-invitation",
  "/organization/delete",
  "/organization/invite-member",
  "/organization/leave",
  "/organization/remove-member",
  "/organization/update",
  "/organization/update-member-role",
];

async function inTransaction(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await work(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Gives a new organisation its roles, and makes the person who created it admin. */
async function openOrg(pool: pg.Pool, roles: RoleSeed[], orgId: string, userId: string): Promise<void> {
  try {
    await inTransaction(pool, async (client) => {
      const declared = await client.query<{ name: string }>("SELECT name FROM dstack.permission ORDER BY name");
      await seedRoles(client, { roles, permissions: declared.rows.map((row) => row.name), orgId });
      await giveOrgRole(client, orgId, userId, ADMIN_ROLE);
    });
  } catch (error) {
    // better-auth has saved the organisation already. Without an admin it would be of no use.
    await pool.query("DELETE FROM auth.organisation WHERE id = $1", [orgId]);
    throw error;
  }
}

const giveOrgRole = (db: Pick<pg.PoolClient, "query">, orgId: string, userId: string, role: string) =>
  db.query(
    `INSERT INTO dstack.user_role (org_id, user_id, role_id)
     SELECT org_id, $2, id FROM dstack.role WHERE org_id = $1 AND name = $3 ON CONFLICT DO NOTHING`,
    [orgId, userId, role],
  );

/** Options for better-auth's organization plugin: dstack's names, and its roles in place of better-auth's. */
export function organisationOptions(pool: pg.Pool, roles: RoleSeed[]) {
  return {
    schema: {
      session: { fields: { activeOrganizationId: "activeOrgId" } },
      organization: { modelName: "organisation" },
      member: { fields: { organizationId: "orgId" } },
      invitation: { fields: { organizationId: "orgId" } },
    },
    // better-auth stops at 100 members otherwise.
    membershipLimit: Number.MAX_SAFE_INTEGER,
    organizationHooks: {
      afterCreateOrganization: ({ organization: created, user: creator }) =>
        openOrg(pool, roles, created.id, creator.id),
      afterAcceptInvitation: async ({ invitation, user: invited }) => {
        await giveOrgRole(pool, invitation.organizationId, invited.id, invitation.role);
      },
    },
  } satisfies Parameters<typeof organization>[0];
}
