import { and, desc, eq, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.js";
import { actionLog, changeLog, eventLog, workflowRuns } from "../db/platform-schema.js";
import type { ReadDb } from "./tracked-db.js";

export type HistoryEntry = {
  createdAt: Date;
  op: string;
  /** Sensitive columns are already "[redacted]" here. */
  before: unknown;
  after: unknown;
  action: string | null;
  actorId: string | null;
  via: string | null;
};

/**
 * A record's changes, newest first. Call it from a read action, whose permission decides who may
 * see the history: `recordHistory(ctx.db, invoices, input.invoiceId)`.
 * @public Apps call this from their actions.
 */
export async function recordHistory(
  db: ReadDb,
  table: PgTable,
  recordId: string,
  options: { limit?: number } = {},
): Promise<HistoryEntry[]> {
  return db
    .select({
      createdAt: changeLog.createdAt,
      op: changeLog.op,
      before: changeLog.before,
      after: changeLog.after,
      action: actionLog.action,
      actorId: actionLog.actorId,
      via: actionLog.via,
    })
    .from(changeLog)
    .leftJoin(actionLog, eq(actionLog.id, changeLog.actionLogId))
    .where(and(eq(changeLog.recordTable, getTableConfig(table).name), eq(changeLog.recordId, recordId)))
    .orderBy(desc(changeLog.createdAt), desc(changeLog.id))
    .limit(options.limit ?? 100);
}

/** How long each log keeps its rows, in days. */
export type Retention = {
  actionLogDays: number;
  changeLogDays: number;
  eventLogDays: number;
  workflowRunsDays: number;
};

const BATCH = 5000;

/** Deletes rows older than the cutoff, a batch at a time so no single statement holds locks for long. */
async function deleteOlderThan(db: Database, table: PgTable, days: number): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const config = getTableConfig(table);
  const name = `"${config.schema ?? "public"}"."${config.name}"`;
  let removed = 0;
  for (;;) {
    const result = await db.$client.query(
      `DELETE FROM ${name} WHERE ctid IN (SELECT ctid FROM ${name} WHERE created_at < $1 LIMIT $2)`,
      [cutoff, BATCH],
    );
    const count = result.rowCount ?? 0;
    removed += count;
    if (count < BATCH) return removed;
  }
}

/**
 * Applies the retention settings to every log. The daily maintenance run calls this.
 * @returns how many rows were deleted.
 */
export async function applyRetention(db: Database, retention: Retention): Promise<number> {
  let removed = 0;
  removed += await deleteOlderThan(db, changeLog, retention.changeLogDays);
  removed += await deleteOlderThan(db, eventLog, retention.eventLogDays);
  removed += await deleteOlderThan(db, workflowRuns, retention.workflowRunsDays);
  removed += await deleteOlderThan(db, actionLog, retention.actionLogDays);
  return removed;
}

/**
 * Removes one person's personal data from the logs, for an erasure request. Their action log rows
 * keep the action, time and outcome, but lose the input, result, IP address and client, and are
 * no longer linked to them. The change log loses `before` and `after` for the records named.
 * @public Apps call this when they handle an erasure request.
 */
export async function scrubPersonalData(
  db: Database,
  person: { userId: string; records?: { table: PgTable; id: string }[] },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(actionLog)
      .set({
        input: null,
        result: sql`jsonb_build_object('ok', ${actionLog.ok})`,
        ip: null,
        client: null,
        actorId: null,
      })
      .where(eq(actionLog.actorId, person.userId));
    for (const record of person.records ?? []) {
      await tx
        .update(changeLog)
        .set({ before: null, after: null })
        .where(and(eq(changeLog.recordTable, getTableConfig(record.table).name), eq(changeLog.recordId, record.id)));
    }
  });
}
