import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { defineAction } from "../core/action.js";
import { ok } from "../core/result.js";
import { errorGroups, errorLog } from "../db/platform-schema.js";

const Group = z.object({
  fingerprint: z.string(),
  errorType: z.string(),
  source: z.string(),
  lastMessage: z.string(),
  count: z.number().int(),
  firstSeen: z.string(),
  lastSeen: z.string(),
});

const Occurrence = z.object({
  id: z.string(),
  createdAt: z.string(),
  source: z.string(),
  sourceRef: z.string().nullable(),
  requestId: z.string().nullable(),
  traceId: z.string().nullable(),
  message: z.string(),
  stack: z.string().nullable(),
  context: z.unknown(),
});

export const errorsList = defineAction({
  name: "errors.list",
  kind: "read",
  auth: "session",
  permission: "errors.read",
  description:
    "Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. " +
    "Pass a fingerprint to get its latest occurrences with stack and context. Each occurrence's requestId " +
    "matches dstack.action_log.request_id, and traceId the trace.",
  input: z.object({ fingerprint: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
  output: z.object({ groups: z.array(Group), occurrences: z.array(Occurrence) }),
  handler: async (ctx, input) => {
    const limit = input.limit ?? 50;
    const groupQuery = ctx.db.select().from(errorGroups);
    const groups = await (
      input.fingerprint ? groupQuery.where(eq(errorGroups.fingerprint, input.fingerprint)) : groupQuery
    )
      .orderBy(desc(errorGroups.lastSeen))
      .limit(limit);
    const occurrences = input.fingerprint
      ? await ctx.db
          .select()
          .from(errorLog)
          .where(eq(errorLog.fingerprint, input.fingerprint))
          .orderBy(desc(errorLog.createdAt))
          .limit(limit)
      : [];
    return ok({
      groups: groups.map((group) => ({
        ...group,
        firstSeen: group.firstSeen.toISOString(),
        lastSeen: group.lastSeen.toISOString(),
      })),
      occurrences: occurrences.map((occurrence) => ({
        ...occurrence,
        createdAt: occurrence.createdAt.toISOString(),
      })),
    });
  },
});
