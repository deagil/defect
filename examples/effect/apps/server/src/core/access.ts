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
};

/** Creates any role from `roles` that is missing. Managed roles get every permission each time. */
export async function seedRoles(client: pg.PoolClient, options: SeedOptions): Promise<void> {
  const { permissions } = options;
  for (const seed of options.roles) {
    const managed = seed.permissions === "all";
    const created = await client.query<{ id: string }>(
      `INSERT INTO defect.role (name, description, managed) VALUES ($1, $2, $3)
       ON CONFLICT (name) DO NOTHING RETURNING id`,
      [seed.name, seed.description, managed],
    );
    if (!managed && created.rows.length === 0) continue;
    const found = await client.query<{ id: string }>("SELECT id FROM defect.role WHERE name = $1", [seed.name]);
    const id = found.rows[0]?.id;
    if (managed) {
      await client.query("DELETE FROM defect.role_permission WHERE role_id = $1 AND NOT (permission = ANY($2))", [
        id,
        permissions,
      ]);
      await client.query("UPDATE defect.role SET managed = true WHERE id = $1", [id]);
    }
    await client.query(
      `INSERT INTO defect.role_permission (role_id, permission)
       SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
      [id, seededPermissions(seed, permissions)],
    );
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
    /** Gives the admin role to the person who signed up with this address. */
    adminEmail?: string | undefined;
  },
): Promise<void> {
  const { permissions } = options;
  const open = options.roles.find((seed) => seed.permissions === "all" && seed.givenOnSignUp);
  if (open) throw new Error(`The role ${open.name} holds every permission, so it cannot be given on sign-up`);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('defect_access', 0))");
    await client.query("INSERT INTO defect.permission (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [
      permissions,
    ]);

    await seedRoles(client, { permissions, roles: options.roles });

    const stale = await client.query<{ name: string }>(
      "SELECT name FROM defect.permission WHERE NOT (name = ANY($1)) ORDER BY name",
      [permissions],
    );
    const staleNames = stale.rows.map((row) => row.name);
    if (staleNames.length > 0) {
      const holder = "'role ' || r.name";
      const users = await client.query<{ permission: string; holder: string }>(
        `SELECT rp.permission, ${holder} AS holder
           FROM defect.role_permission rp JOIN defect.role r ON r.id = rp.role_id
          WHERE rp.permission = ANY($1)
         UNION ALL
         SELECT permission, 'a direct grant to ' || actor_id FROM defect.permission_grants WHERE permission = ANY($1)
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
      await client.query("DELETE FROM defect.permission WHERE name = ANY($1)", [staleNames]);
      log("info", "dropped permissions no action declares", { permissions: staleNames });
    }

    if (options.adminEmail) await giveAdmin(client, options.adminEmail);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function giveAdmin(client: pg.PoolClient, email: string): Promise<void> {
  const given = await client.query<{ user_id: string }>(
    `INSERT INTO defect.user_role (user_id, role_id)
     SELECT u.id, r.id FROM auth."user" u, defect.role r WHERE lower(u.email) = lower($1) AND r.name = $2
     ON CONFLICT DO NOTHING RETURNING user_id`,
    [email, ADMIN_ROLE],
  );
  const found = await client.query('SELECT 1 FROM auth."user" WHERE lower(email) = lower($1)', [email]);
  if (found.rows.length === 0) {
    log("warn", "ADMIN_EMAIL is set, but no one has signed up with it yet. Sign up, then restart.", { email });
  } else if (given.rows.length > 0) {
    log("warn", "gave the admin role to ADMIN_EMAIL. Unset ADMIN_EMAIL now that there is an admin.", { email });
  }
}

/** Gives a new person the roles marked `givenOnSignUp`. */
export async function giveSignUpRoles(pool: pg.Pool, userId: string, seeds: readonly RoleSeed[]): Promise<void> {
  const names = seeds.filter((seed) => seed.givenOnSignUp).map((seed) => seed.name);
  if (names.length === 0) return;
  await pool.query(
    `INSERT INTO defect.user_role (user_id, role_id)
     SELECT $1, id FROM defect.role WHERE name = ANY($2) AND NOT managed ON CONFLICT DO NOTHING`,
    [userId, names],
  );
}

/** Gives a role to the person with this email. For the grant script and for tests. */
export async function giveRole(pool: pg.Pool, email: string, roleName: string): Promise<string> {
  const result = await pool.query<{ user_id: string }>(
    `INSERT INTO defect.user_role (user_id, role_id)
     SELECT u.id, r.id FROM auth."user" u, defect.role r WHERE lower(u.email) = lower($1) AND r.name = $2
     ON CONFLICT (user_id, role_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING user_id`,
    [email, roleName],
  );
  const userId = result.rows[0]?.user_id;
  if (!userId) throw new Error(`no one has signed up as ${email}, or there is no role named ${roleName}`);
  return userId;
}
