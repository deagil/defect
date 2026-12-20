import { Schema } from "effect";
import type { JsonSchema } from "./generate-client.js";

export function jsonSchema(schema: Schema.Constraint, _io: "input" | "output"): JsonSchema {
  const document = Schema.toJsonSchemaDocument(schema);
  // Inline definitions would need $ref support in the client generator, so shared ones are not allowed yet.
  if (Object.keys(document.definitions).length > 0) {
    throw new Error("action schemas may not use identifiers, because the client generator cannot follow references");
  }
  return document.schema;
}
