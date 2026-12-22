import { Schema } from "effect";
import type { JsonSchema } from "./generate-client.js";

export function jsonSchema(schema: Schema.Constraint, _io: "input" | "output"): JsonSchema {
  const document = Schema.toJsonSchemaDocument(schema);
  // Inline definitions would need $ref support in the client generator, so shared ones are not allowed yet.
  if (Object.keys(document.definitions).length > 0) {
    throw new Error("action schemas may not use identifiers, because the client generator cannot follow references");
  }
  return emptyStructAsObject(schema, document.schema);
}

/**
 * Effect describes `Schema.Struct({})` as "anything but null", because it accepts any non-null value.
 * An action's input is always a JSON object, and MCP clients reject a tool whose input is not one.
 */
function emptyStructAsObject(schema: Schema.Constraint, described: JsonSchema): JsonSchema {
  const isEmptyStruct =
    Schema.isSchema(schema) && "fields" in schema && Object.keys(Object(schema.fields)).length === 0;
  return isEmptyStruct ? { type: "object", properties: {} } : described;
}
