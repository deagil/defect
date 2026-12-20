import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actions } from "../actions/index.js";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { type JsonSchema, typedClient } from "./generate-client.js";
import { jsonSchema } from "./json-schema.js";
import { errorStatus } from "./result.js";

const actionList = Object.values(actions).toSorted((a, b) => (a.name < b.name ? -1 : 1));

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.DSTACK_GENERATED_DIR ?? join(here, "../generated");

const statusText: Record<number, string> = {
  400: "Invalid input, or a write without an idempotency key",
  401: "Not signed in",
  403: "Missing permission",
  404: "Not found",
  409: "Conflict with the current state, or a reused idempotency key",
  500: "Unexpected failure",
  504: "An outbound call timed out",
};

function errorResponses(): Record<string, unknown> {
  return Object.fromEntries(
    [...new Set(Object.values(errorStatus))].map((status) => [
      String(status),
      {
        description: statusText[status],
        content: { "application/json": { schema: { $ref: "#/components/schemas/Failure" } } },
      },
    ]),
  );
}

function toolInput(input: JsonSchema, isWrite: boolean): JsonSchema {
  if (!isWrite) return input;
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

function write(name: string, contents: string): void {
  writeFileSync(join(outDir, name), contents);
}

export function generate(): void {
  mkdirSync(outDir, { recursive: true });

  const paths: Record<string, unknown> = {};
  const tools: unknown[] = [];
  const events = new Set<string>();

  for (const action of actionList) {
    paths[`/actions/${action.name}`] = {
      post: {
        operationId: action.name,
        summary: action.description,
        security: action.auth === "session" ? [{ session: [] }, { bearer: [] }] : [],
        parameters:
          action.kind === "write"
            ? [
                {
                  name: "Idempotency-Key",
                  in: "header",
                  required: true,
                  schema: { type: "string" },
                },
              ]
            : [],
        requestBody: {
          required: true,
          content: { "application/json": { schema: jsonSchema(action.input, "input") } },
        },
        responses: {
          "200": {
            description: "Action result",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { ok: { type: "boolean", const: true }, value: jsonSchema(action.output, "output") },
                  required: ["ok", "value"],
                },
              },
            },
          },
          ...errorResponses(),
        },
      },
    };
    tools.push({
      name: action.name,
      description: action.description,
      inputSchema: toolInput(jsonSchema(action.input, "input"), action.kind === "write"),
    });
    for (const event of action.events) events.add(event);
  }

  const openapi = {
    openapi: "3.1.0",
    info: { title: `${APP_NAME} API`, version: APPLICATION_VERSION },
    paths,
    components: {
      schemas: {
        Failure: {
          type: "object",
          properties: {
            ok: { type: "boolean", const: false },
            error: {
              type: "object",
              properties: {
                code: { type: "string", enum: Object.keys(errorStatus) },
                message: { type: "string" },
              },
              required: ["code", "message"],
            },
          },
          required: ["ok", "error"],
        },
      },
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "better-auth.session_token" },
        bearer: { type: "http", scheme: "bearer" },
      },
    },
  };

  const reference = [
    "# API reference",
    "",
    "Generated from `actions/`. Do not edit by hand.",
    "",
    ...actionList.flatMap((action) => [
      `## ${action.name}`,
      "",
      action.description,
      "",
      `- kind: ${action.kind}`,
      `- auth: ${action.auth}`,
      `- permission: ${action.permission ?? "none"}`,
      `- events: ${action.events.join(", ") || "none"}`,
      "",
    ]),
  ].join("\n");

  const llms = [
    `# ${APP_NAME} API`,
    "",
    "Call POST /actions/:name. Writes require Idempotency-Key.",
    "",
    ...actionList.map((action) => `- ${action.name}: ${action.description}`),
    "",
  ].join("\n");

  write("openapi.json", `${JSON.stringify(openapi, null, 2)}\n`);
  write("mcp-tools.json", `${JSON.stringify({ tools }, null, 2)}\n`);
  write("events.json", `${JSON.stringify({ events: [...events].toSorted() }, null, 2)}\n`);
  write("reference.md", reference);
  write("llms.txt", llms);
  write(
    "client.ts",
    typedClient(
      actionList.map((action) => ({
        name: action.name,
        kind: action.kind,
        input: jsonSchema(action.input, "input"),
        output: jsonSchema(action.output, "output"),
      })),
      Object.keys(errorStatus),
    ),
  );
}

const entry = process.argv[1] ?? "";
if (entry.endsWith("generate.ts") || entry.endsWith("generate.js")) {
  generate();
  console.log(`generated artifacts in ${outDir}`);
}
