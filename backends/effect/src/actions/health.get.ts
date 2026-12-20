import { Schema } from "effect";
import type { ActionDef } from "../core/action.js";
import { ok } from "../core/result.js";

export const HealthInput = Schema.Struct({
  ping: Schema.String,
});

export const HealthOutput = Schema.Struct({
  status: Schema.Literal("ok"),
  ping: Schema.String,
});

export const healthGet: ActionDef<{ ping: string }, { status: "ok"; ping: string }> = {
  name: "health.get",
  kind: "read",
  auth: "public",
  description: "Return API health.",
  input: HealthInput,
  output: HealthOutput,
  events: [],
  handler: async (_ctx, input) => ok({ status: "ok", ping: input.ping }),
};
