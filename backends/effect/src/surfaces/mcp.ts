import {
  type CallToolResult,
  Server,
  type Tool,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { Effect, Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { actions } from "../actions/index.js";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { findAction, type RunRequest } from "../core/action.js";
import { unknownInputs } from "../core/http-api.js";
import { isTool } from "../core/mcp-tools.js";
import { err, type Result } from "../core/result.js";
import { runAction } from "../core/runner.js";
import manifest from "../generated/mcp-tools.json" with { type: "json" };
// dstack:multi-tenant
import { callerOrg } from "./actor.js";
// dstack:end multi-tenant
import { type ActorOptions, callerDetails } from "./actor.js";
import { mcpAuthRoutes, mcpUnauthorized, resolveMcpActor } from "./mcp-auth.js";
import { fromLimitedWebHandler } from "./body-limit.js";

// The type TypeScript infers from the JSON file changes with every action, so it is not used.
const tools: Tool[] = JSON.parse(JSON.stringify(manifest.tools));

const run = (name: string, input: unknown, request: RunRequest) => runAction(actions, name, input, request);

/** MCP clients cannot set headers per call, so write tools take the key as an argument. */
function splitKey(name: string, args: Record<string, unknown>) {
  if (findAction(actions, name)?.kind !== "write") return { input: args, idempotencyKey: null };
  const { idempotencyKey, ...input } = args;
  return { input, idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : null };
}

const answer = (result: Result<unknown>): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(result) }],
  isError: !result.ok,
});

export function mcpRoutes(options: ActorOptions) {
  return Layer.unwrap(
    Effect.gen(function* () {
      // The MCP package calls back with promises, so capture what those calls need.
      const runPromise = Effect.runPromiseWith(yield* Effect.context<Effect.Services<ReturnType<typeof run>>>());

      const handle = async (request: Request): Promise<Response> => {
        const actorId = await resolveMcpActor(request.headers, options);
        if (!actorId) return mcpUnauthorized(options.auth);
        const server = new Server({ name: APP_NAME, version: APPLICATION_VERSION }, { capabilities: { tools: {} } });
        server.setRequestHandler("tools/list", () => ({ tools }));
        server.setRequestHandler("tools/call", async (call) => {
          const { name, arguments: args = {} } = call.params;
          const { input, idempotencyKey } = splitKey(name, args);
          const action = findAction(actions, name);
          if (action && !isTool(action)) {
            return answer(err("forbidden", `${name} cannot be run over MCP. Ask the person to do it in the app.`));
          }
          const unknown = action && unknownInputs(action, input);
          if (unknown) return answer(err("invalid_input", unknown));
          const result = await runPromise(
            run(name, input, {
              actorId,
              // dstack:multi-tenant
              orgId: await callerOrg(request.headers, actorId, options),
              // dstack:end multi-tenant
              requestId: crypto.randomUUID(),
              idempotencyKey,
              credential: "token",
              via: "mcp",
              ...callerDetails(request.headers),
            }),
          );
          return answer(result);
        });

        // Stateless: each request gets its own server, so any instance can answer it.
        const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
        await server.connect(transport);
        return transport.handleRequest(request);
      };
      // Discovery metadata and the sign-in and consent pages for OAuth.
      const authRoutes = fromLimitedWebHandler(
        async (request) => (await mcpAuthRoutes(options.auth, request)) ?? new Response("Not found", { status: 404 }),
      );
      return Layer.mergeAll(
        HttpRouter.add("*", "/mcp", fromLimitedWebHandler(handle)),
        HttpRouter.add("GET", "/.well-known/*", authRoutes),
        HttpRouter.add("GET", "/oauth/*", authRoutes),
      );
    }),
  );
}
