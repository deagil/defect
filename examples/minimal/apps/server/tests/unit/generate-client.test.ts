import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type JsonSchema, typeOf } from "../../src/core/generate-client.js";

describe("typeOf", () => {
  it.each([
    [z.object({ id: z.string(), count: z.number().optional() }), '{ "id": string; "count"?: number }'],
    [z.array(z.union([z.string(), z.null()])), "Array<string | null>"],
    [z.enum(["a", "b"]), '"a" | "b"'],
    [z.record(z.string(), z.number()), "Record<string, number>"],
    [z.unknown(), "unknown"],
  ])("describes schema %#", (schema, expected) => {
    const json: JsonSchema = JSON.parse(JSON.stringify(z.toJSONSchema(schema)));
    expect(typeOf(json)).toBe(expected);
  });
});
