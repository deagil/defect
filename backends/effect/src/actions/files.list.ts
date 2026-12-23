import { and, getColumns, isNotNull, isNull } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
import { descending, paged, pageInput, pageOutput } from "../core/paging.js";
import { permission } from "../core/record-access.js";
import { storedFiles } from "../db/storage-schema.js";

export const filesList = defineAction({
  name: "files.list",
  kind: "read",
  http: "GET /files",
  access: permission("files.read"),
  label: { running: "Listing files", done: "Listed files" },
  description: "The files, newest first. Leaves out uploads that are not finished.",
  input: Schema.Struct(pageInput),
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
    ...pageOutput,
  }),
  handler: function* (input) {
    const db = yield* ReadDb;
    const { rows, nextCursor } = yield* paged(
      input,
      descending(storedFiles.createdAt, storedFiles.id),
      ({ key, after, orderBy, limit }) =>
        db
          .select({ ...getColumns(storedFiles), pageKey: key })
          .from(storedFiles)
          .where(and(isNotNull(storedFiles.uploadedAt), isNull(storedFiles.deletedAt), after))
          .orderBy(...orderBy)
          .limit(limit),
    );
    const files = rows.map((row) => ({ ...row, fileId: row.id, createdAt: row.createdAt.toISOString() }));
    return { files, nextCursor };
  },
});
