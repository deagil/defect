import type pg from "pg";
import type { RoleSeed } from "../roles.js";
import { log } from "./log.js";
import type { Access } from "./record-access.js";

/** The managed role that holds every permission. */
export const ADMIN_ROLE = "admin";

/** Every permission the given actions and access rules name, sorted and without repeats. */
export function declaredPermissions(
  actions: Iterable<{ access: Access }>,
  rules: Iterable<{ permissions: readonly string[] }> = [],
): string[] {
  const names = new Set<string>();
  for (const { access } of actions) {
    if (access === "public") continue;
    if (access.kind === "permission") names.add(access.name);
    else for (const name of access.rules.permissions) names.add(name);
  }
  for (const { permissions } of rules) for (const name of permissions) names.add(name);
  return [...names].toSorted();
}

function seededPermissions(seed: RoleSeed, permissions: string[]): string[] {
  if (seed.permissions === "all") return permissions;
  const wanted = seed.permissions;
  return typeof wanted === "function"
    ? permissions.filter((name) => wanted(name))
    : permissions.filter((name) => wanted.includes(name));
}

type SeedOptions = {
  permissions: string[];
  roles: RoleSeed[];
  // dstack:multi-tenant
  orgId: string;
  // dstack:end multi-tenant
};

/** Creates any role from `roles` that is missing. Managed roles get every permission each time. */
export async function seedRoles(client: pg.PoolClient, options: SeedOptions): Promise<void> {
  const { permissions } = options;
  for (const seed of options.roles) {
    const managed = seed.permissions === "all";
    // dstack:multi-tenant
    const created = await client.query<{ id: string }>(
      `INSERT INTO dstack.role (name, description, managed, org_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, name) DO NOTHING RETURNING id`,
      [seed.name, seed.description, managed, options.orgId],
    );
    // dstack:end multi-tenant
    // dstack:single-tenant
    // const created = await client.query<{ id: string }>(
    //   `INSERT INTO dstack.role (name, description, managed) VALUES ($1, $2, $3)
    //    ON CONFLICT (name) DO NOTHING RETURNING id`,
    //   [seed.name, seed.description, managed],
    // );
    // dstack:end single-tenant
    if (!managed && created.rows.length === 0) continue;
    // dstack:multi-tenant
    const found = await client.query<{ id: string }>("SELECT id FROM dstack.role WHERE name = $1 AND org_id = $2", [
      seed.name,
      options.orgId,
    ]);
    // dstack:end multi-tenant
    // dstack:single-tenant
    // const found = await client.query<{ id: string }>("SELECT id FROM dstack.role WHERE name = $1", [seed.name]);
    // dstack:end single-tenant
    const id = found.rows[0]?.id;
    if (managed) {
      await client.query("DELETE FROM dstack.role_permission WHERE role_id = $1 AND NOT (permission = ANY($2))", [
        id,
        permissions,
      ]);
      await client.query("UPDATE dstack.role SET managed = true WHERE id = $1", [id]);
    }
    // dstack:multi-tenant
    await client.query(
      `INSERT INTO dstack.role_permission (role_id, permission, org_id)
       SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING`,
      [id, seededPermissions(seed, permissions), options.orgId],
    );
    // dstack:end multi-tenant
    // dstack:single-tenant
    // await client.query(
    //   `INSERT INTO dstack.role_permission (role_id, permission)
    //    SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
    //   [id, seededPermissions(seed, permissions)],
    // );
    // dstack:end single-tenant
  }
}

/**
 * Brings the permission list and the roles in line with the code. Runs when the server starts, in one
 * transaction that other instances wait for:
 *
 * 1. Adds the permissions the actions declare.
 * 2. Runs `seedRoles`: missing roles are created, and managed roles brought up to date.
 * 3. Drops permissions no action declares any more. If a role or a direct grant still uses one, it
 *    stops with an error naming them, so the deploy fails rather than leaving a dangling grant.
 */
export async function syncAccess(
  pool: pg.Pool,
  options: {
    permissions: string[];
    roles: RoleSeed[];
    // dstack:single-tenant
    // /** Gives the admin role to the person who signed up with this address. */
    // adminEmail?: string | undefined;
    // dstack:end single-tenant
  },
): Promise<void> {
  const { permissions } = options;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dstack_access', 0))");
    await client.query("INSERT INTO dstack.permission (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [
      permissions,
    ]);

    // dstack:multi-tenant
    const orgs = await client.query<{ id: string }>("SELECT id FROM auth.organisation ORDER BY id");
    for (const org of orgs.rows) await seedRoles(client, { permissions, roles: options.roles, orgId: org.id });
    // dstack:end multi-tenant
    // dstack:single-tenant
    // await seedRoles(client, { permissions, roles: options.roles });
    // dstack:end single-tenant

    const stale = await client.query<{ name: string }>(
      "SELECT name FROM dstack.permission WHERE NOT (name = ANY($1)) ORDER BY name",
      [permissions],
    );
    const staleNames = stale.rows.map((row) => row.name);
    if (staleNames.length > 0) {
      // dstack:multi-tenant
      const holder = "'role ' || r.name || ' in organisation ' || r.org_id";
      // dstack:end multi-tenant
      // dstack:single-tenant
      // const holder = "'role ' || r.name";
      // dstack:end single-tenant
      const users = await client.query<{ permission: string; holder: string }>(
        `SELECT rp.permission, ${holder} AS holder
           FROM dstack.role_permission rp JOIN dstack.role r ON r.id = rp.role_id
          WHERE rp.permission = ANY($1)
         UNION ALL
         SELECT permission, 'a direct grant to ' || actor_id FROM dstack.permission_grants WHERE permission = ANY($1)
         ORDER BY 1, 2`,
        [staleNames],
      );
      if (users.rows.length > 0) {
        const lines = users.rows.map((row) => `  ${row.permission}: ${row.holder}`).join("\n");
        throw new Error(
          `These permissions are no longer declared by any action but are still held:\n${lines}\n` +
            "Remove them from those roles (roles.save) and grants, or declare them again, then start the server.",
        );
      }
      await client.query("DELETE FROM dstack.permission WHERE name = ANY($1)", [staleNames]);
      log("info", "dropped permissions no action declares", { permissions: staleNames });
    }

    // dstack:single-tenant
    // if (options.adminEmail) await giveAdmin(client, options.adminEmail);
    // dstack:end single-tenant
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// dstack:single-tenant
// async function giveAdmin(client: pg.PoolClient, email: string): Promise<void> {
//   const given = await client.query<{ user_id: string }>(
//     `INSERT INTO dstack.user_role (user_id, role_id)
//      SELECT u.id, r.id FROM auth."user" u, dstack.role r WHERE lower(u.email) = lower($1) AND r.name = $2
//      ON CONFLICT DO NOTHING RETURNING user_id`,
//     [email, ADMIN_ROLE],
//   );
//   const found = await client.query('SELECT 1 FROM auth."user" WHERE lower(email) = lower($1)', [email]);
//   if (found.rows.length === 0) {
//     log("warn", "ADMIN_EMAIL is set, but no one has signed up with it yet. Sign up, then restart.", { email });
//   } else if (given.rows.length > 0) {
//     log("warn", "gave the admin role to ADMIN_EMAIL. Unset ADMIN_EMAIL now that there is an admin.", { email });
//   }
// }
// dstack:end single-tenant

// dstack:multi-tenant
/** Gives a role in an organisation to one of its members. For the grant script and for tests. */
export async function giveRole(pool: pg.Pool, email: string, roleName: string, orgSlug: string): Promise<string> {
  const result = await pool.query<{ user_id: string }>(
    `INSERT INTO dstack.user_role (org_id, user_id, role_id)
     SELECT o.id, u.id, r.id
       FROM auth.organisation o
       JOIN auth.member m ON m.org_id = o.id
       JOIN auth."user" u ON u.id = m.user_id
       JOIN dstack.role r ON r.org_id = o.id
      WHERE o.slug = $3 AND lower(u.email) = lower($1) AND r.name = $2
     ON CONFLICT (user_id, role_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING user_id`,
    [email, roleName, orgSlug],
  );
  const userId = result.rows[0]?.user_id;
  if (!userId) throw new Error(`${email} is not a member of ${orgSlug}, or it has no role named ${roleName}`);
  return userId;
}
// dstack:end multi-tenant
// dstack:single-tenant
// /** Gives a role to the person with this email. For the grant script and for tests. */
// export async function giveRole(pool: pg.Pool, email: string, roleName: string): Promise<string> {
//   const result = await pool.query<{ user_id: string }>(
//     `INSERT INTO dstack.user_role (user_id, role_id)
//      SELECT u.id, r.id FROM auth."user" u, dstack.role r WHERE lower(u.email) = lower($1) AND r.name = $2
//      ON CONFLICT (user_id, role_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING user_id`,
//     [email, roleName],
//   );
//   const userId = result.rows[0]?.user_id;
//   if (!userId) throw new Error(`no one has signed up as ${email}, or there is no role named ${roleName}`);
//   return userId;
// }
// dstack:end single-tenant
