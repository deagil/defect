import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { startWorkflow } from "../core/context.js";
import { NotFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { Files } from "../services/files.js";
import { fileRemoval } from "../workflows/files.workflow.js";

export const filesDelete = defineAction({
  name: "files.delete",
  kind: "write",
  http: "DELETE /files/:fileId",
  access: permission("files.delete"),
  label: { running: "Deleting a file", done: "Deleted a file" },
  description: "Delete a file for good. Nobody can see it from now on, and storage removes it shortly after.",
  input: Schema.Struct({ fileId: Schema.NonEmptyString }),
  output: Schema.Struct({ fileId: Schema.String }),
  errors: [NotFound],
  handler: function* ({ fileId }) {
    const files = yield* Files;
    yield* startWorkflow(fileRemoval, yield* files.remove(fileId));
    return { fileId };
  },
});
