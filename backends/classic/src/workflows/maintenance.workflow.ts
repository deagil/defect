import { z } from "zod";
import { defineWorkflow } from "../core/workflow.js";

export const maintenance = defineWorkflow({
  name: "maintenance",
  input: z.object({ keepKeysForDays: z.number().int().positive() }),
  key: () => "daily",
  schedule: { cron: "0 3 * * *", input: { keepKeysForDays: 30 } },
  handler: async (ctx, input) => {
    await ctx.step("prune-idempotency-keys", () => ctx.platform.pruneIdempotencyKeys(input.keepKeysForDays));
  },
});
