import { and, desc, eq, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { PoolClient } from "pg";
import type { Database } from "../db/client.js";
import { actionLog, changeLog, errorLog, eventLog, idempotencyKeys, workflowRuns } from "../db/platform-schema.js";
import { reportError } from "./errors.js";
import { type ReadDb, recordTableName } from "./tracked-db.js";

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
    .where(and(eq(changeLog.recordTable, recordTableName(table)), eq(changeLog.recordId, recordId)))
    .orderBy(desc(changeLog.createdAt), desc(changeLog.id))
    .limit(options.limit ?? 100);
}

/** How long each log keeps its rows, in days. */
export type Retention = {
  actionLogDays: number;
  changeLogDays: number;
  eventLogDays: number;
  workflowRunsDays: number;
  idempotencyKeysDays: number;
  errorLogDays: number;
};

const BATCH = 5000;
const DAY = 86_400_000;

type Query = Pick<PoolClient, "query">;

/** Deletes rows older than the cutoff, a batch at a time so no single statement grows too large. */
async function deleteOlderThan(client: Query, table: PgTable, days: number): Promise<number> {
  const cutoff = new Date(Date.now() - days * DAY);
  const config = getTableConfig(table);
  const name = `"${config.schema ?? "public"}"."${config.name}"`;
  let removed = 0;
  for (;;) {
    const result = await client.query(
      `DELETE FROM ${name} WHERE ctid IN (SELECT ctid FROM ${name} WHERE created_at < $1 LIMIT $2)`,
      [cutoff, BATCH],
    );
    const count = result.rowCount ?? 0;
    removed += count;
    if (count < BATCH) return removed;
  }
}

/**
 * Deletes rows older than the retention settings from every log and the idempotency keys. One
 * instance at a time: returns null without doing anything while another holds the lock.
 * @returns how many rows were deleted.
 */
export async function applyRetention(db: Database, retention: Retention): Promise<number | null> {
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtextextended('dstack_cleanup', 0)) AS locked",
    );
    if (!rows[0]?.locked) {
      await client.query("ROLLBACK");
      return null;
    }
    const tables: [PgTable, number][] = [
      [changeLog, retention.changeLogDays],
      [eventLog, retention.eventLogDays],
      [workflowRuns, retention.workflowRunsDays],
      [actionLog, retention.actionLogDays],
      [idempotencyKeys, retention.idempotencyKeysDays],
      [errorLog, retention.errorLogDays],
    ];
    let removed = 0;
    for (const [table, days] of tables) removed += await deleteOlderThan(client, table, days);
    await client.query("COMMIT");
    return removed;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Runs `applyRetention` a minute after the server starts and then once a day. Every server runs
 * the timer; the lock keeps two from cleaning up at once.
 */
export function startCleanup(
  db: Database,
  retention: Retention,
  timing = { firstAfterMs: 60_000, everyMs: DAY },
): { stop: () => void } {
  const run = () => {
    applyRetention(db, retention).catch((error: unknown) =>
      reportError({ source: "schedule", sourceRef: "cleanup", error }),
    );
  };
  let repeat: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    run();
    repeat = setInterval(run, timing.everyMs);
    repeat.unref();
  }, timing.firstAfterMs);
  first.unref();
  return {
    stop: () => {
      clearTimeout(first);
      clearInterval(repeat);
    },
  };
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
        .where(and(eq(changeLog.recordTable, recordTableName(record.table)), eq(changeLog.recordId, record.id)));
    }
  });
}
