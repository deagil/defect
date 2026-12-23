import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { permission } from "../core/record-access.js";
import { Files } from "../services/files.js";

export const filesCreate = defineAction({
  name: "files.create",
  kind: "write",
  http: "POST /files",
  access: permission("files.upload"),
  label: { running: "Saving a file", done: "Saved a file" },
  description:
    "Start an upload. Then get a link from files.uploadLink, send the file itself there, and call files.finish. " +
    "An upload that is not finished within a day is removed.",
  input: Schema.Struct({
    // No control characters, which have no place in a name.
    name: Schema.String.check(Schema.isPattern(/^\P{Cc}{1,255}$/u)),
    contentType: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[\w.+-]{1,63}\/[\w.+-]{1,127}$/))),
    sizeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  output: Schema.Struct({ fileId: Schema.String }),
  handler: function* ({ contentType = "application/octet-stream", ...file }) {
    const files = yield* Files;
    return { fileId: yield* files.create({ ...file, contentType }) };
  },
});
