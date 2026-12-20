import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { actionList } from "../actions/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.DSTACK_GENERATED_DIR ?? join(here, "../generated");

function jsonSchema(schema: z.ZodType): unknown {
  return z.toJSONSchema(schema);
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
        security: action.auth === "session" ? [{ session: [] }] : [],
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
          content: { "application/json": { schema: jsonSchema(action.input) } },
        },
        responses: {
          "200": {
            description: "Action result",
            content: { "application/json": { schema: jsonSchema(action.output) } },
          },
        },
      },
    };
    tools.push({
      name: action.name,
      description: action.description,
      inputSchema: jsonSchema(action.input),
    });
    for (const event of action.events) events.add(event);
  }

  const openapi = {
    openapi: "3.1.0",
    info: { title: "dstack API", version: "0.1.0" },
    paths,
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "better-auth.session_token" },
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
      `- events: ${action.events.join(", ") || "none"}`,
      "",
    ]),
  ].join("\n");

  const llms = [
    "# dstack API",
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
}

const entry = process.argv[1] ?? "";
if (entry.endsWith("generate.ts") || entry.endsWith("generate.js")) {
  generate();
  console.log(`generated artifacts in ${outDir}`);
}
