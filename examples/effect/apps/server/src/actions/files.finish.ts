import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { NotFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { Files } from "../services/files.js";

export const filesFinish = defineAction({
  name: "files.finish",
  kind: "write",
  http: "POST /files/:fileId/finish",
  access: permission("files.upload"),
  label: { running: "Finishing an upload", done: "Finished an upload" },
  description: "Say that a file has been sent, so that others can see it. Only for whoever started the upload.",
  input: Schema.Struct({ fileId: Schema.NonEmptyString }),
  output: Schema.Struct({ fileId: Schema.String }),
  errors: [NotFound],
  handler: function* ({ fileId }) {
    const files = yield* Files;
    yield* files.finish(fileId);
    return { fileId };
  },
});
