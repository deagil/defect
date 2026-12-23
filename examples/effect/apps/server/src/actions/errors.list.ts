import { and, eq, getColumns } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
import { descending, paged, pageInput, pageOutput } from "../core/paging.js";
import { permission } from "../core/record-access.js";
import { errorGroups, errorLog } from "../db/platform-schema.js";

const Group = Schema.Struct({
  fingerprint: Schema.String,
  errorType: Schema.String,
  source: Schema.String,
  lastMessage: Schema.String,
  count: Schema.Int,
  firstSeen: Schema.String,
  lastSeen: Schema.String,
});

const Occurrence = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  source: Schema.String,
  sourceRef: Schema.NullOr(Schema.String),
  requestId: Schema.NullOr(Schema.String),
  traceId: Schema.NullOr(Schema.String),
  message: Schema.String,
  stack: Schema.NullOr(Schema.String),
  context: Schema.Unknown,
});

const toGroup = (group: typeof errorGroups.$inferSelect) => ({
  ...group,
  firstSeen: group.firstSeen.toISOString(),
  lastSeen: group.lastSeen.toISOString(),
});

export const errorsList = defineAction({
  name: "errors.list",
  kind: "read",
  http: "GET /errors",
  access: permission("errors.read"),
  label: { running: "Listing recent errors", done: "Listed recent errors" },
  description:
    "Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. " +
    "Pass a fingerprint to get that group and its occurrences with stack and context, newest first. Each " +
    "occurrence's requestId matches defect.action_log.request_id, and traceId the trace. A group whose error " +
    "happens again moves to the first page.",
  input: Schema.Struct({
    fingerprint: Schema.optionalKey(Schema.String),
    ...pageInput,
  }),
  output: Schema.Struct({ groups: Schema.Array(Group), occurrences: Schema.Array(Occurrence), ...pageOutput }),
  handler: function* ({ fingerprint, ...page }) {
    const db = yield* ReadDb;
    if (fingerprint === undefined) {
      const { rows, nextCursor } = yield* paged(
        page,
        descending(errorGroups.lastSeen, errorGroups.fingerprint),
        ({ key, after, orderBy, limit }) =>
          db
            .select({ ...getColumns(errorGroups), pageKey: key })
            .from(errorGroups)
            .where(after)
            .orderBy(...orderBy)
            .limit(limit),
      );
      return { groups: rows.map(toGroup), occurrences: [], nextCursor };
    }
    const groups = yield* db.select().from(errorGroups).where(eq(errorGroups.fingerprint, fingerprint));
    // Fewer than usual by default, because each has a stack.
    const { rows, nextCursor } = yield* paged(
      { limit: 20, ...page },
      descending(errorLog.createdAt, errorLog.id),
      ({ key, after, orderBy, limit }) =>
        db
          .select({ ...getColumns(errorLog), pageKey: key })
          .from(errorLog)
          .where(and(eq(errorLog.fingerprint, fingerprint), after))
          .orderBy(...orderBy)
          .limit(limit),
    );
    const occurrences = rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
    return { groups: groups.map(toGroup), occurrences, nextCursor };
  },
});
