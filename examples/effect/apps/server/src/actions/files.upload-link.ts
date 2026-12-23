import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { NotFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { Files } from "../services/files.js";

export const filesUploadLink = defineAction({
  name: "files.uploadLink",
  kind: "read",
  http: "GET /files/:fileId/upload-link",
  access: permission("files.upload"),
  label: { running: "Starting an upload", done: "Started an upload" },
  description:
    "Where to send a file made with files.create: a PUT to `url` with exactly these `headers` and the file as the " +
    "body. The link works for 15 minutes. Ask again for a new one. Only for whoever started the upload.",
  input: Schema.Struct({ fileId: Schema.NonEmptyString }),
  output: Schema.Struct({
    url: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
    expiresAt: Schema.String,
  }),
  errors: [NotFound],
  handler: function* ({ fileId }) {
    const files = yield* Files;
    return yield* files.uploadLink(fileId);
  },
});
