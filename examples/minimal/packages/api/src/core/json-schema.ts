import { z } from "zod";
import type { JsonSchema } from "./generate-client.js";

export function jsonSchema(schema: z.ZodType, io: "input" | "output"): JsonSchema {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io });
  // Zod's type allows the full vocabulary. typedClient() turns anything it does not know into unknown.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return rest as JsonSchema;
}
