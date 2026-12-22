import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OpenApi } from "effect/http-api";
import { accessRules } from "../access/index.js";
import { actions } from "../actions/index.js";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { type JsonSchema, typedClient } from "./generate-client.js";
import type { ActionDef } from "./action.js";
import { accessReference } from "./describe-access.js";
import { type ErrorClass, ownErrors } from "./failures.js";
import { API_PREFIX, toHttpApi } from "./http-api.js";
import { jsonSchema } from "./json-schema.js";
import type { Access } from "./record-access.js";
import { parseRoute } from "./route.js";
import { errorStatus } from "./result.js";

const actionList = Object.values(actions).toSorted((a, b) => (a.name < b.name ? -1 : 1));

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.DSTACK_GENERATED_DIR ?? join(here, "../generated");

type OwnError = { code: string; status: number; details: JsonSchema | null };

const describeErrors = (declared: readonly ErrorClass[]): OwnError[] =>
  ownErrors(declared).map(({ code, status, details }) => ({
    code,
    status,
    details: details && jsonSchema(details, "output"),
  }));

/** Tools list no errors in MCP, so the description says which ones to expect. */
function toolDescription(description: string, own: OwnError[]): string {
  return own.length > 0 ? `${description} Can fail with: ${own.map((error) => error.code).join(", ")}.` : description;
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

const security: Record<ActionDef["auth"], Record<string, string[]>[]> = {
  public: [],
  session: [{ session: [] }, { bearer: [] }],
  link: [{ link: [] }],
};
const methods = { GET: "get", POST: "post", PUT: "put", PATCH: "patch", DELETE: "delete" } as const;

/** Effect describes the routes. What the runner adds, sign-in and the summaries, is filled in here. */
function describeApi(): unknown {
  const spec = OpenApi.fromApi(toHttpApi(actionList).api);
  for (const action of actionList) {
    const { method, path } = parseRoute(action.http);
    const address = `${API_PREFIX}${path.replaceAll(/:([^/]+)/g, "{$1}")}`;
    const operation = spec.paths[address]?.[methods[method]];
    if (!operation) throw new Error(`${action.name} is missing from the API description`);
    operation.summary = action.description;
    operation.security = security[action.auth];
  }
  return {
    ...spec,
    info: { title: `${APP_NAME} API`, version: APPLICATION_VERSION },
    components: {
      ...spec.components,
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "better-auth.session_token" },
        bearer: { type: "http", scheme: "bearer" },
        link: { type: "apiKey", in: "header", name: "x-dstack-link" },
      },
    },
  };
}

function describeAccess(access: Access): string {
  if (access === "public") return "public";
  if (access.kind === "permission") return `the ${access.name} permission`;
  if (access.kind === "link") return `whoever has the secret link of one of the ${access.rules.name}`;
  if (access.kind === "list") return `anyone signed in, limited to the ${access.rules.name} they can see`;
  return `whoever the rules of ${access.rules.name} let ${access.ability} the record in ${access.param}`;
}

function write(name: string, contents: string): void {
  writeFileSync(join(outDir, name), contents);
}

export function generate(): void {
  mkdirSync(outDir, { recursive: true });

  const tools: unknown[] = [];
  const events = new Set<string>();

  for (const action of actionList) {
    const own = describeErrors(action.errors);
    for (const event of action.events) events.add(event);
    // MCP clients act with a token, and have no link.
    if (action.sessionOnly || action.auth === "link") continue;
    tools.push({
      name: action.name,
      description: toolDescription(action.description, own),
      inputSchema: toolInput(jsonSchema(action.input, "input"), action.kind === "write"),
    });
  }

  const openapi = describeApi();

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
      `- route: ${action.http.replace(" ", ` ${API_PREFIX}`)}`,
      `- kind: ${action.kind}`,
      `- access: ${describeAccess(action.access)}${action.sessionOnly ? ", signed in to the app itself" : ""}`,
      `- errors: ${
        describeErrors(action.errors)
          .map((error) => `${error.code} (${error.status})`)
          .join(", ") || "none of its own"
      }`,
      `- events: ${action.events.join(", ") || "none"}`,
      "",
    ]),
  ].join("\n");

  const llms = [
    `# ${APP_NAME} API`,
    "",
    `Every path is under ${API_PREFIX}. Writes need an Idempotency-Key header.`,
    "",
    ...actionList.map((action) => `- ${action.http}: ${action.description}`),
    "",
  ].join("\n");

  write("openapi.json", `${JSON.stringify(openapi, null, 2)}\n`);
  write("mcp-tools.json", `${JSON.stringify({ tools }, null, 2)}\n`);
  write("events.json", `${JSON.stringify({ events: [...events].toSorted() }, null, 2)}\n`);
  write("reference.md", reference);
  write("access.md", accessReference(accessRules));
  write("llms.txt", llms);
  write(
    "client.ts",
    typedClient(
      actionList.map((action) => ({
        name: action.name,
        kind: action.kind,
        http: action.http,
        input: jsonSchema(action.input, "input"),
        output: jsonSchema(action.output, "output"),
        errors: describeErrors(action.errors),
      })),
      Object.keys(errorStatus),
      API_PREFIX,
    ),
  );
}

const entry = process.argv[1] ?? "";
if (entry.endsWith("generate.ts") || entry.endsWith("generate.js")) {
  generate();
  console.log(`generated artifacts in ${outDir}`);
}
