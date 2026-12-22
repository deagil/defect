export type JsonSchema = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  prefixItems?: JsonSchema[];
  additionalProperties?: boolean | JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  description?: string;
};

const primitives: Record<string, string> = {
  string: "string",
  number: "number",
  integer: "number",
  boolean: "boolean",
  null: "null",
};

function union(types: string[]): string {
  return [...new Set(types)].join(" | ");
}

function objectType(schema: JsonSchema): string {
  const fields = Object.entries(schema.properties ?? {}).map(
    ([key, value]) => `${JSON.stringify(key)}${schema.required?.includes(key) ? "" : "?"}: ${typeOf(value)}`,
  );
  const extra = schema.additionalProperties;
  if (fields.length === 0) {
    if (extra && typeof extra === "object") return `Record<string, ${typeOf(extra)}>`;
    return extra === false ? "Record<string, never>" : "Record<string, unknown>";
  }
  return `{ ${fields.join("; ")} }`;
}

/** Schemas it does not recognise become `unknown`, never a wrong type. */
export function typeOf(schema: JsonSchema): string {
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return union(schema.enum.map((value) => JSON.stringify(value)));
  const options = schema.anyOf ?? schema.oneOf;
  if (options) return union(options.map(typeOf));
  if (schema.allOf) return schema.allOf.map((part) => `(${typeOf(part)})`).join(" & ");
  if (Array.isArray(schema.type)) return union(schema.type.map((type) => typeOf({ ...schema, type })));
  if (schema.type === "array") {
    return schema.prefixItems ? "unknown[]" : `Array<${schema.items ? typeOf(schema.items) : "unknown"}>`;
  }
  if (schema.type === "object") return objectType(schema);
  return primitives[schema.type ?? ""] ?? "unknown";
}

type ClientAction = { name: string; kind: string; input: JsonSchema; output: JsonSchema };

export function typedClient(actions: ClientAction[], errorCodes: string[]): string {
  const entries = actions.map(
    (action) =>
      `  ${JSON.stringify(action.name)}: {\n` +
      `    kind: ${JSON.stringify(action.kind)};\n` +
      `    input: ${typeOf(action.input)};\n` +
      `    output: ${typeOf(action.output)};\n` +
      "  };",
  );
  return `// Generated from actions/. Do not edit by hand.

export type Actions = {
${entries.join("\n")}
};

export type ErrorCode = ${union(errorCodes.map((code) => JSON.stringify(code)))};

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: { code: ErrorCode; message: string } };

type Arguments<K extends keyof Actions> = Actions[K]["kind"] extends "write"
  ? [input: Actions[K]["input"], idempotencyKey: string]
  : [input: Actions[K]["input"]];

function isActionResult<T>(value: unknown): value is ActionResult<T> {
  return typeof value === "object" && value !== null && "ok" in value;
}

/**
 * \`describeClient\` names the caller in the server's action log, such as \`web /invoices\`. It is a
 * debugging hint and never grants anything.
 */
export function createClient(
  baseUrl: string,
  getHeaders?: () => Record<string, string>,
  describeClient: () => string = () => "dstack-client",
) {
  return {
    async call<K extends keyof Actions>(name: K, ...args: Arguments<K>): Promise<ActionResult<Actions[K]["output"]>> {
      const [input, idempotencyKey] = args;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "x-dstack-client": describeClient(),
        ...getHeaders?.(),
      };
      if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
      const response = await fetch(\`\${baseUrl}/actions/\${name}\`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json().catch(() => null);
      return isActionResult<Actions[K]["output"]>(body)
        ? body
        : { ok: false, error: { code: "internal", message: \`Unexpected response (\${response.status})\` } };
    },
  };
}
`;
}
