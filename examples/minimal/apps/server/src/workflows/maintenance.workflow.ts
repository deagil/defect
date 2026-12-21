import { z } from "zod";
import { defineWorkflow } from "../core/workflow.js";
import { retention } from "../retention.js";

export const maintenance = defineWorkflow({
  name: "maintenance",
  input: z.object({ keepKeysForDays: z.number().int().positive() }),
  schedule: { cron: "0 3 * * *", input: () => ({ keepKeysForDays: 30 }) },
  handler: async (ctx, input) => {
    await ctx.step("prune-idempotency-keys", () => ctx.platform.pruneIdempotencyKeys(input.keepKeysForDays));
    await ctx.step("apply-retention", () => ctx.platform.applyRetention(retention));
  },
});
