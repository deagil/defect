import type pg from "pg";

// dstack:multi-tenant
/** An organisation with these members, who hold no role in it yet. */
export async function addOrg(pool: pg.Pool, orgId: string, userIds: string[] = []): Promise<void> {
  await pool.query(
    "INSERT INTO auth.organisation (id, name, slug, created_at) VALUES ($1, $1, $1, now()) ON CONFLICT DO NOTHING",
    [orgId],
  );
  await pool.query(
    `INSERT INTO auth.member (id, org_id, user_id, role, created_at)
     SELECT gen_random_uuid()::text, $1, unnest($2::text[]), 'member', now() ON CONFLICT DO NOTHING`,
    [orgId, userIds],
  );
}

/** Gives a person one permission directly, in an organisation of their own. */
export async function grantPermission(pool: pg.Pool, userId: string, permission: string): Promise<void> {
  const orgId = `org-of-${userId}`;
  await addOrg(pool, orgId, [userId]);
  await pool.query("INSERT INTO dstack.permission_grants (org_id, actor_id, permission) VALUES ($1, $2, $3)", [
    orgId,
    userId,
    permission,
  ]);
}
// dstack:end multi-tenant
// dstack:single-tenant
// /** Gives a person one permission directly. */
// export async function grantPermission(pool: pg.Pool, userId: string, permission: string): Promise<void> {
//   await pool.query("INSERT INTO dstack.permission_grants (actor_id, permission) VALUES ($1, $2)", [userId, permission]);
// }
// dstack:end single-tenant
