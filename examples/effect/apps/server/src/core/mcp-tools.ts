import type { ActionDef } from "./action.js";
import { ownErrors } from "./failures.js";
import type { JsonSchema } from "./generate-client.js";
import { jsonSchema } from "./json-schema.js";

/**
 * Whether MCP clients get this action as a tool. They act with a token and have no link, so actions
 * that need a sign-in to the app itself or a link are left out, as are those with `mcp: "hidden"`.
 */
export const isTool = (action: Pick<ActionDef, "auth" | "mcp" | "sessionOnly">): boolean =>
  action.mcp !== "hidden" && !action.sessionOnly && action.auth !== "link";

/** The assistant says what it does in these words, so an action it can run cannot be without them. */
export function needLabels(actions: readonly ActionDef[]): void {
  const without = actions.filter((action) => isTool(action) && !action.label).map(({ name }) => name);
  if (without.length === 0) return;
  throw new Error(`${without.join(", ")}: add a label, such as { running: "Listing files", done: "Listed files" }`);
}

/** What a client may tell a person before it runs a tool, such as to ask first. They protect nothing by themselves. */
function annotations({ kind, destructive }: ActionDef) {
  if (kind === "read") return { readOnlyHint: true };
  // Repeating a call with the same arguments repeats its idempotency key, so it does nothing more.
  return { readOnlyHint: false, destructiveHint: destructive, idempotentHint: true };
}

/** Tools list no errors in MCP, so the description says which ones to expect. */
function describe({ description, errors }: ActionDef): string {
  const codes = ownErrors(errors).map((error) => error.code);
  return codes.length > 0 ? `${description} Can fail with: ${codes.join(", ")}.` : description;
}

function inputSchema(action: ActionDef): JsonSchema {
  const input = jsonSchema(action.input, "input");
  if (action.kind === "read") return input;
  return {
    ...input,
    properties: {
      ...input.properties,
      idempotencyKey: {
        type: "string",
        description: "Identifies this operation. Send the same value when retrying, and a new one otherwise.",
      },
    },
    required: [...(input.required ?? []), "idempotencyKey"],
  };
}

/** The tools of `generated/mcp-tools.json`, which `/mcp` lists. */
export const toTools = (actions: readonly ActionDef[]) =>
  actions.filter(isTool).map((action) => ({
    name: action.name,
    description: describe(action),
    inputSchema: inputSchema(action),
    annotations: annotations(action),
  }));

/** The same in words, for the API reference. */
export function describeTool(action: ActionDef): string {
  if (!isTool(action)) return "not a tool";
  if (action.kind === "read") return "a tool that only reads";
  return action.destructive ? "a destructive tool" : "a tool that writes";
}
