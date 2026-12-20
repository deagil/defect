import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { actionList } from "../actions/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.DSTACK_GENERATED_DIR ?? join(here, "../generated");

function jsonSchema(schema: Schema.Constraint): unknown {
  return Schema.toJsonSchemaDocument(schema);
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
      "",
    ]),
  ].join("\n");

  const llms = [
    "# dstack API",
    "",
    ...actionList.map((action) => `- ${action.name}: ${action.description}`),
    "",
  ].join("\n");

  writeFileSync(join(outDir, "openapi.json"), `${JSON.stringify(openapi, null, 2)}\n`);
  writeFileSync(join(outDir, "mcp-tools.json"), `${JSON.stringify({ tools }, null, 2)}\n`);
  writeFileSync(join(outDir, "events.json"), `${JSON.stringify({ events: [...events].toSorted() }, null, 2)}\n`);
  writeFileSync(join(outDir, "reference.md"), reference);
  writeFileSync(join(outDir, "llms.txt"), llms);
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  generate();
  console.log(`generated artifacts in ${outDir}`);
}
