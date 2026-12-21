import { Schema } from "effect";
import { applyRetention } from "../core/logs.js";
import { pruneIdempotencyKeys } from "../core/maintenance.js";
import { defineWorkflow, step } from "../core/workflow.js";
import { retention } from "../retention.js";

export const maintenance = defineWorkflow({
  name: "maintenance",
  input: Schema.Struct({ day: Schema.String, keepKeysForDays: Schema.Finite }),
  key: ({ day }) => day,
  schedule: {
    cron: "0 3 * * *",
    input: (scheduledAt) => ({ day: scheduledAt.toISOString().slice(0, 10), keepKeysForDays: 30 }),
  },
  handler: function* (input) {
    yield* step({
      name: "prune-idempotency-keys",
      success: Schema.Finite,
      execute: pruneIdempotencyKeys(input.keepKeysForDays),
    });
    yield* step({ name: "apply-retention", success: Schema.Finite, execute: applyRetention(retention) });
  },
});
