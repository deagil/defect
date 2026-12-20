import { z } from "zod";
import { defineAction } from "../core/action.js";
import { ok } from "../core/result.js";

export const healthGet = defineAction({
  name: "health.get",
  kind: "read",
  auth: "public",
  description: "Return API health.",
  input: z.object({ ping: z.string() }),
  output: z.object({ status: z.literal("ok"), ping: z.string() }),
  handler: async (_ctx, input) => ok({ status: "ok" as const, ping: input.ping }),
});
