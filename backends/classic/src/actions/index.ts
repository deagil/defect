import type { ActionDef } from "../core/action.js";
import { healthGet } from "./health.get.js";

export const actionList: ActionDef[] = [
  {
    name: healthGet.name,
    kind: healthGet.kind,
    auth: healthGet.auth,
    description: healthGet.description,
    input: healthGet.input,
    output: healthGet.output,
    events: healthGet.events,
    handler: async (ctx, input) => healthGet.handler(ctx, healthGet.input.parse(input)),
  },
];

export const actions: Record<string, ActionDef> = Object.fromEntries(
  actionList.map((action) => [action.name, action]),
);
