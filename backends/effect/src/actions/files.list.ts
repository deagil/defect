import { and, desc, isNotNull, isNull } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
import { permission } from "../core/record-access.js";
import { storedFiles } from "../db/storage-schema.js";

export const filesList = defineAction({
  name: "files.list",
  kind: "read",
  http: "GET /files",
  access: permission("files.read"),
  description: "The files, newest first. Leaves out uploads that are not finished.",
  input: Schema.Struct({
    limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  }),
  output: Schema.Struct({
    files: Schema.Array(
      Schema.Struct({
        fileId: Schema.String,
        name: Schema.String,
        contentType: Schema.String,
        sizeBytes: Schema.Int,
        uploadedBy: Schema.String,
        createdAt: Schema.String,
      }),
    ),
  }),
  handler: function* ({ limit = 50 }) {
    const db = yield* ReadDb;
    const rows = yield* db
      .select()
      .from(storedFiles)
      .where(and(isNotNull(storedFiles.uploadedAt), isNull(storedFiles.deletedAt)))
      .orderBy(desc(storedFiles.createdAt), desc(storedFiles.id))
      .limit(limit);
    return { files: rows.map((row) => ({ ...row, fileId: row.id, createdAt: row.createdAt.toISOString() })) };
  },
});
