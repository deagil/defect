import { and, desc, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { Cause, Clock, Effect, Layer, Schedule } from "effect";
import { AppDb } from "../db/client.js";
import {
  actionLog,
  changeLog,
  errorLog,
  eventLog,
  idempotencyKeys,
  rateLimits,
  workflowRuns,
} from "../db/platform-schema.js";
import { ReadDb } from "./context.js";
import { fieldsSeen } from "./field-access.js";
import { rulesFor } from "./rules.js";
import { reportError } from "./errors.js";
import { type Executor, recordTableName } from "./tracked-db.js";

/**
 * A record's changes, newest first. Yield it from a read action, whose permission decides who may
 * see the history: `yield* recordHistory(invoices, input.invoiceId)`.
 * For a table with access rules, a record the caller cannot see has no history, and the fields they
 * cannot see are left out of the rest.
 * Sensitive columns are already "[redacted]" in `before` and `after`.
 * @public Apps call this from their actions.
 */
export const recordHistory = Effect.fn("recordHistory")(function* (
  table: PgTable,
  recordId: string,
  options: { limit?: number } = {},
) {
  const db = yield* ReadDb;
  const rules = rulesFor(table);
  const shown = rules ? yield* fieldsSeen(rules, recordId) : undefined;
  if (shown === null) return [];
  const changes = yield* db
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
  if (!shown) return changes;
  return changes.map((change) => ({
    ...change,
    before: onlyFields(change.before, shown),
    after: onlyFields(change.after, shown),
  }));
});

const onlyFields = (row: unknown, shown: readonly string[]): unknown =>
  typeof row === "object" && row !== null
    ? Object.fromEntries(Object.entries(row).filter(([key]) => shown.includes(key)))
    : row;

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

/** Deletes rows older than the cutoff, a batch at a time so no single statement grows too large. */
const deleteOlderThan = Effect.fn("deleteOlderThan")(function* (tx: Executor, table: PgTable, days: number) {
  const cutoff = new Date((yield* Clock.currentTimeMillis) - days * 86_400_000).toISOString();
  let removed = 0;
  for (;;) {
    const { rowCount } = yield* tx.execute(
      sql`DELETE FROM ${table} WHERE ctid IN (SELECT ctid FROM ${table} WHERE created_at < ${cutoff}::timestamptz LIMIT ${BATCH})`,
    );
    removed += rowCount;
    if (rowCount < BATCH) return removed;
  }
});

/**
 * Deletes rows older than the retention settings from every log and the idempotency keys, and old rate limit counts. One
 * instance at a time: returns null without doing anything while another holds the lock.
 */
export const applyRetention = Effect.fn("applyRetention")(function* (retention: Retention) {
  const db = yield* AppDb;
  return yield* db.transaction((tx) =>
    Effect.gen(function* () {
      const { rows } = yield* tx.execute(
        sql`SELECT pg_try_advisory_xact_lock(hashtextextended('dstack_cleanup', 0)) AS locked`,
      );
      if (rows[0]?.locked !== true) return null;
      const tables: [PgTable, number][] = [
        [changeLog, retention.changeLogDays],
        [eventLog, retention.eventLogDays],
        [workflowRuns, retention.workflowRunsDays],
        [actionLog, retention.actionLogDays],
        [idempotencyKeys, retention.idempotencyKeysDays],
        [errorLog, retention.errorLogDays],
        // No limit covers more than a day, so older counts are over.
        [rateLimits, 1],
      ];
      let removed = 0;
      for (const [table, days] of tables) removed += yield* deleteOlderThan(tx, table, days);
      return removed;
    }),
  );
});

/**
 * Runs `applyRetention` a minute after the server starts and then once a day. Every server runs
 * the timer; the lock keeps two from cleaning up at once.
 */
export function cleanupLayer(retention: Retention, timing = { firstAfter: "1 minute", every: "1 day" } as const) {
  return Layer.effectDiscard(
    applyRetention(retention).pipe(
      Effect.catchCause((cause) =>
        Effect.promise(() => reportError({ source: "schedule", sourceRef: "cleanup", error: Cause.squash(cause) })),
      ),
      Effect.repeat(Schedule.spaced(timing.every)),
      Effect.delay(timing.firstAfter),
      Effect.forkScoped,
    ),
  );
}

/**
 * Removes one person's personal data from the logs, for an erasure request. Their action log rows
 * keep the action, time and outcome, but lose the input, result, IP address and client, and are
 * no longer linked to them. The change log loses `before` and `after` for the records named.
 * @public Apps call this when they handle an erasure request.
 */
export const scrubPersonalData = Effect.fn("scrubPersonalData")(function* (person: {
  userId: string;
  records?: { table: PgTable; id: string }[];
}) {
  const db = yield* AppDb;
  yield* db.transaction((tx) =>
    Effect.gen(function* () {
      yield* tx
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
        yield* tx
          .update(changeLog)
          .set({ before: null, after: null })
          .where(and(eq(changeLog.recordTable, recordTableName(record.table)), eq(changeLog.recordId, record.id)));
      }
    }),
  );
});
