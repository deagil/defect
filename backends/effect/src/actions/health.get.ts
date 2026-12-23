import { Effect, Schema } from "effect";
import { defineAction } from "../core/action.js";

export const healthGet = defineAction({
  name: "health.get",
  kind: "read",
  http: "GET /health",
  access: "public",
  label: { running: "Checking that the app is up", done: "Checked that the app is up" },
  description: "Return API health.",
  input: Schema.Struct({ ping: Schema.String }),
  output: Schema.Struct({ status: Schema.Literal("ok"), ping: Schema.String }),
  handler: (input) => Effect.succeed({ status: "ok" as const, ping: input.ping }),
});
