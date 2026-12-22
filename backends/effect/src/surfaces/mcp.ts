import { Server, type Tool, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { Effect, Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import type { WorkflowEngine } from "effect/workflow";
import { actions } from "../actions/index.js";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { findAction } from "../core/action.js";
import { runAction } from "../core/runner.js";
import type { AppDb } from "../db/client.js";
import manifest from "../generated/mcp-tools.json" with { type: "json" };
import { type ActorOptions, callerDetails, resolveActor } from "./actor.js";
import { fromLimitedWebHandler } from "./body-limit.js";

// The type TypeScript infers from the JSON file changes with every action, so it is not used.
const tools: Tool[] = JSON.parse(JSON.stringify(manifest.tools));

/** MCP clients cannot set headers per call, so write tools take the key as an argument. */
function splitKey(name: string, args: Record<string, unknown>) {
  if (findAction(actions, name)?.kind !== "write") return { input: args, idempotencyKey: null };
  const { idempotencyKey, ...input } = args;
  return { input, idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : null };
}

export function mcpRoutes(options: ActorOptions) {
  return Layer.unwrap(
    Effect.gen(function* () {
      // The MCP package calls back with promises, so capture what those calls need.
      const runPromise = Effect.runPromiseWith(yield* Effect.context<AppDb | WorkflowEngine.WorkflowEngine>());

      const handle = async (request: Request): Promise<Response> => {
        const server = new Server({ name: APP_NAME, version: APPLICATION_VERSION }, { capabilities: { tools: {} } });
        server.setRequestHandler("tools/list", () => ({ tools }));
        server.setRequestHandler("tools/call", async (call) => {
          const { name, arguments: args = {} } = call.params;
          const { input, idempotencyKey } = splitKey(name, args);
          const actorId = await resolveActor(request.headers, options);
          const result = await runPromise(
            runAction(actions, name, input, {
              actorId,
              requestId: crypto.randomUUID(),
              idempotencyKey,
              via: "mcp",
              ...callerDetails(request.headers),
            }),
          );
          return { content: [{ type: "text", text: JSON.stringify(result) }], isError: !result.ok };
        });

        // Stateless: each request gets its own server, so any instance can answer it.
        const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
        await server.connect(transport);
        return transport.handleRequest(request);
      };
      return HttpRouter.add("*", "/mcp", fromLimitedWebHandler(handle));
    }),
  );
}
