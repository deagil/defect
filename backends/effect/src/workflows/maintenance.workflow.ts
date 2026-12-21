import { Schema } from "effect";
import { pruneIdempotencyKeys } from "../core/maintenance.js";
import { defineWorkflow, step } from "../core/workflow.js";

export const maintenance = defineWorkflow({
  name: "maintenance",
  input: Schema.Struct({ keepKeysForDays: Schema.Finite }),
  key: () => "daily",
  schedule: { cron: "0 3 * * *", input: { keepKeysForDays: 30 } },
  handler: function* (input) {
    yield* step({
      name: "prune-idempotency-keys",
      success: Schema.Finite,
      execute: pruneIdempotencyKeys(input.keepKeysForDays),
    });
  },
});
