import { and, asc, isNotNull, isNull, lt, or } from "drizzle-orm";
import { DateTime, Effect, Schema } from "effect";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
import { permission } from "../core/record-access.js";
import { storedFiles } from "../db/storage-schema.js";
import { ABANDONED_HOURS, objectKey } from "../services/files.js";

/** Files that should not be in storage any more: deleted, or never finished. */
export const isLeftover = Effect.fnUntraced(function* () {
  const before = DateTime.toDateUtc(DateTime.subtract(yield* DateTime.now, { hours: ABANDONED_HOURS }));
  const abandoned = and(isNull(storedFiles.uploadedAt), lt(storedFiles.createdAt, before));
  return or(isNotNull(storedFiles.deletedAt), abandoned);
});

export const filesLeftovers = defineAction({
  name: "files.leftovers",
  kind: "read",
  http: "GET /files/leftovers",
  access: permission("files.clean-up"),
  mcp: "hidden",
  description: "Files to remove from storage: deleted ones, and uploads that were never finished. For the cleanup.",
  input: Schema.Struct({}),
  output: Schema.Struct({ files: Schema.Array(Schema.Struct({ fileId: Schema.String, key: Schema.String })) }),
  handler: function* () {
    const db = yield* ReadDb;
    const rows = yield* db
      .select()
      .from(storedFiles)
      .where(yield* isLeftover())
      .orderBy(asc(storedFiles.createdAt))
      .limit(500);
    return { files: rows.map((row) => ({ fileId: row.id, key: objectKey(row) })) };
  },
});
