import { z } from "zod";
import type { ActionDef } from "../core/action.js";
import { ok } from "../core/result.js";

export const healthGet: ActionDef<{ ping: string }, { status: "ok"; ping: string }> = {
  name: "health.get",
  kind: "read",
  auth: "public",
  description: "Return API health.",
  input: z.object({ ping: z.string() }),
  output: z.object({ status: z.literal("ok"), ping: z.string() }),
  events: [],
  handler: async (_ctx, input) => ok({ status: "ok", ping: input.ping }),
};
