import { Server, type Tool, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { actions } from "../actions/index.js";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { findAction } from "../core/action.js";
import { runAction } from "../core/runner.js";
import type { Database } from "../db/client.js";
import manifest from "../generated/mcp-tools.json" with { type: "json" };
// dstack:multi-tenant
import { callerOrg } from "./actor.js";
// dstack:end multi-tenant
import { type ActorOptions, callerDetails } from "./actor.js";
import { mcpAuthRoutes, mcpUnauthorized, resolveMcpActor } from "./mcp-auth.js";

// The type TypeScript infers from the JSON file changes with every action, so it is not used.
const tools: Tool[] = JSON.parse(JSON.stringify(manifest.tools));

/** MCP clients cannot set headers per call, so write tools take the key as an argument. */
function splitKey(name: string, args: Record<string, unknown>) {
  if (findAction(actions, name)?.kind !== "write") return { input: args, idempotencyKey: null };
  const { idempotencyKey, ...input } = args;
  return { input, idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : null };
}

export function createMcpApp(options: ActorOptions & { db: Database }): Hono {
  const app = new Hono();

  // Discovery metadata and the sign-in and consent pages for OAuth.
  app.get("/.well-known/*", async (c) => (await mcpAuthRoutes(options.auth, c.req.raw)) ?? c.notFound());
  app.get("/oauth/*", async (c) => (await mcpAuthRoutes(options.auth, c.req.raw)) ?? c.notFound());

  app.all("/mcp", async (c) => {
    const actorId = await resolveMcpActor(c.req.raw.headers, options);
    if (!actorId) return mcpUnauthorized(options.auth);
    const server = new Server({ name: APP_NAME, version: APPLICATION_VERSION }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", () => ({ tools }));
    server.setRequestHandler("tools/call", async (request) => {
      const { name, arguments: args = {} } = request.params;
      const result = await runAction(options.db, actions, name, splitKey(name, args).input, {
        actorId,
        // dstack:multi-tenant
        orgId: await callerOrg(c.req.raw.headers, actorId, options),
        // dstack:end multi-tenant
        requestId: crypto.randomUUID(),
        idempotencyKey: splitKey(name, args).idempotencyKey,
        via: "mcp",
        ...callerDetails(c.req.raw.headers),
      });
      return { content: [{ type: "text", text: JSON.stringify(result) }], isError: !result.ok };
    });

    // Stateless: each request gets its own server, so any instance can answer it.
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(c.req.raw);
  });

  return app;
}
