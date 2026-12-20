import type pg from "pg";

/** The steps Effect recorded for an invoice's payout, in order. */
export async function stepsOf(pool: pg.Pool, invoiceId: string): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT activity.payload::json ->> 'name' AS name
       FROM cluster_messages activity
       JOIN cluster_messages run USING (entity_type, entity_id)
      WHERE run.tag = 'run' AND run.payload::json ->> 'invoiceId' = $1 AND activity.tag = 'activity'
      ORDER BY activity.rowid`,
    [invoiceId],
  );
  return rows.map((row) => row.name);
}
