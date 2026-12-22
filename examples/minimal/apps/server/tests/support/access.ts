import type pg from "pg";

/** Gives a person one permission directly. */
export async function grantPermission(pool: pg.Pool, userId: string, permission: string): Promise<void> {
  await pool.query("INSERT INTO dstack.permission_grants (actor_id, permission) VALUES ($1, $2)", [userId, permission]);
}
