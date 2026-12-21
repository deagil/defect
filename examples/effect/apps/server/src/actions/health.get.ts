import { Schema } from "effect";
import { defineAction } from "../core/action.js";

export const healthGet = defineAction({
  name: "health.get",
  kind: "read",
  auth: "public",
  description: "Return API health.",
  input: Schema.Struct({ ping: Schema.String }),
  output: Schema.Struct({ status: Schema.Literal("ok"), ping: Schema.String }),
  // oxlint-disable-next-line require-yield -- a handler is a generator even when it yields nothing
  handler: function* (_ctx, input) {
    return { status: "ok" as const, ping: input.ping };
  },
});
