import { desc, eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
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

export const errorsList = defineAction({
  name: "errors.list",
  kind: "read",
  http: "GET /errors",
  access: permission("errors.read"),
  description:
    "Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. " +
    "Pass a fingerprint to get its latest occurrences with stack and context. Each occurrence's requestId " +
    "matches dstack.action_log.request_id, and traceId the trace.",
  input: Schema.Struct({
    fingerprint: Schema.optionalKey(Schema.String),
    limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  }),
  output: Schema.Struct({ groups: Schema.Array(Group), occurrences: Schema.Array(Occurrence) }),
  handler: function* (input) {
    const db = yield* ReadDb;
    const limit = input.limit ?? 50;
    const groupQuery = db.select().from(errorGroups);
    const groups = yield* (
      input.fingerprint ? groupQuery.where(eq(errorGroups.fingerprint, input.fingerprint)) : groupQuery
    )
      .orderBy(desc(errorGroups.lastSeen))
      .limit(limit);
    const occurrences = input.fingerprint
      ? yield* db
          .select()
          .from(errorLog)
          .where(eq(errorLog.fingerprint, input.fingerprint))
          .orderBy(desc(errorLog.createdAt))
          .limit(limit)
      : [];
    return {
      groups: groups.map((group) => ({
        ...group,
        firstSeen: group.firstSeen.toISOString(),
        lastSeen: group.lastSeen.toISOString(),
      })),
      occurrences: occurrences.map((occurrence) => ({
        ...occurrence,
        createdAt: occurrence.createdAt.toISOString(),
      })),
    };
  },
});
