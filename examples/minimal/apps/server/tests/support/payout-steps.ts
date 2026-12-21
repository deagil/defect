import type pg from "pg";

/** The steps DBOS recorded for an invoice's payout, in order. */
export async function stepsOf(pool: pg.Pool, invoiceId: string): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    "SELECT function_name AS name FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id",
    [`invoice-payout:${invoiceId}`],
  );
  return rows.map((row) => row.name);
}
