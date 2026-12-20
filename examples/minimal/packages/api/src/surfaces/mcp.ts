import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actions } from "../actions/index.js";
import type { Database } from "../db/client.js";
import { runAction } from "../core/runner.js";

const generatedDir = join(dirname(fileURLToPath(import.meta.url)), "../generated");

type JsonRpc = {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: { name?: unknown; arguments?: unknown };
};

export function createMcpApp(opts: { db: Database; testAuth: boolean }): Hono {
  const app = new Hono();

  app.post("/mcp", async (c) => {
    const body = await c.req.json<JsonRpc>();
    if (body.method === "tools/list") {
      const tools = JSON.parse(readFileSync(join(generatedDir, "mcp-tools.json"), "utf8")) as unknown;
      return c.json({ jsonrpc: "2.0", id: body.id ?? null, result: tools });
    }
    if (body.method === "tools/call") {
      const rawName = body.params?.name;
      const name = typeof rawName === "string" ? rawName : "";
      const input = body.params?.arguments ?? {};
      const actorHeader = opts.testAuth ? c.req.header("x-dstack-actor") : undefined;
      const result = await runAction(opts.db, actions, name, input, {
        actorId: actorHeader ?? null,
        requestId: crypto.randomUUID(),
        idempotencyKey: c.req.header("idempotency-key") ?? null,
      });
      return c.json({
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: { content: [{ type: "text", text: JSON.stringify(result) }] },
      });
    }
    return c.json({
      jsonrpc: "2.0",
      id: body.id ?? null,
      error: { code: -32601, message: `Unknown method ${body.method}` },
    });
  });

  return app;
}
