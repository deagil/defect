import { and, eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { Db } from "../core/context.js";
import { permission } from "../core/record-access.js";
import { storedFiles } from "../db/storage-schema.js";
import { isLeftover } from "./files.leftovers.js";

export const filesForget = defineAction({
  name: "files.forget",
  kind: "write",
  http: "POST /files/:fileId/forget",
  access: permission("files.clean-up"),
  mcp: "hidden",
  description: "Drop the record of a file that is gone from storage. For the cleanup. Leaves any other file alone.",
  input: Schema.Struct({ fileId: Schema.NonEmptyString }),
  output: Schema.Struct({ fileId: Schema.String }),
  handler: function* ({ fileId }) {
    const db = yield* Db;
    yield* db.delete(storedFiles).where(and(eq(storedFiles.id, fileId), yield* isLeftover()));
    return { fileId };
  },
});
