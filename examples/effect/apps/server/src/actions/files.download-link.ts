import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { NotFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { Files } from "../services/files.js";

export const filesDownloadLink = defineAction({
  name: "files.downloadLink",
  kind: "read",
  http: "GET /files/:fileId/download-link",
  access: permission("files.read"),
  label: { running: "Making a download link", done: "Made a download link" },
  description:
    "A link to fetch a file with. It works for 15 minutes, for anyone who has it, and a browser saves the file " +
    "under its own name.",
  input: Schema.Struct({ fileId: Schema.NonEmptyString }),
  output: Schema.Struct({ url: Schema.String, expiresAt: Schema.String }),
  errors: [NotFound],
  handler: function* ({ fileId }) {
    const files = yield* Files;
    return yield* files.downloadLink(fileId);
  },
});
