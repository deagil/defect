import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { defineAction } from "../../src/core/action.js";
import { describeTool, isTool, needLabels, toTools } from "../../src/core/mcp-tools.js";
import { permission } from "../../src/core/record-access.js";

const common = {
  description: "x",
  access: permission("x"),
  input: Schema.Struct({ id: Schema.String }),
  output: Schema.Void,
  handler: () => Effect.void,
} as const;
const write = { ...common, kind: "write" } as const;

const read = defineAction({ ...common, kind: "read", name: "read", http: "GET /x" });
const change = defineAction({ ...write, name: "change", http: "PATCH /x" });
const remove = defineAction({ ...write, name: "remove", http: "DELETE /x" });
const cancel = defineAction({ ...write, name: "cancel", http: "POST /x/cancel", destructive: true });
const unpin = defineAction({ ...write, name: "unpin", http: "DELETE /x/pin", destructive: false });
const hidden = defineAction({ ...write, name: "hidden", http: "PUT /x/role", mcp: "hidden" });
const byHand = defineAction({ ...write, name: "byHand", http: "POST /x/leave", sessionOnly: true });

describe("the tools MCP clients see", () => {
  it.each([
    [read, { readOnlyHint: true }],
    [change, { readOnlyHint: false, destructiveHint: false, idempotentHint: true }],
    [remove, { readOnlyHint: false, destructiveHint: true, idempotentHint: true }],
    [cancel, { readOnlyHint: false, destructiveHint: true, idempotentHint: true }],
    [unpin, { readOnlyHint: false, destructiveHint: false, idempotentHint: true }],
  ])("have the hints of $name", (action, annotations) => {
    expect(toTools([action])).toMatchObject([{ name: action.name, annotations }]);
  });

  it("leave out hidden actions, and those that need more than a token", () => {
    expect(toTools([hidden, read, byHand]).map((tool) => tool.name)).toEqual(["read"]);
    expect([hidden, byHand].map(isTool)).toEqual([false, false]);
  });

  it("ask for an idempotency key in writes only", () => {
    expect(toTools([read, change]).map((tool) => tool.inputSchema.required)).toEqual([
      ["id"],
      ["id", "idempotencyKey"],
    ]);
  });

  it("need words for a person, unless they are hidden", () => {
    const labelled = defineAction({
      ...write,
      name: "a",
      http: "POST /x",
      label: { running: "Adding", done: "Added" },
    });
    expect(() => needLabels([labelled, hidden, byHand])).not.toThrow();
    expect(() => needLabels([labelled, read])).toThrow("read: add a label");
  });

  it("are described in the reference", () => {
    expect([read, change, remove, hidden].map(describeTool)).toEqual([
      "a tool that only reads",
      "a tool that writes",
      "a destructive tool",
      "not a tool",
    ]);
  });

  it("cannot be a read that destroys", () => {
    // @ts-expect-error Only a write can be destructive.
    const wrong = defineAction({ ...common, kind: "read", name: "a", http: "GET /x", destructive: true });
    expect(toTools([wrong])).toMatchObject([{ annotations: { readOnlyHint: true } }]);
  });
});
