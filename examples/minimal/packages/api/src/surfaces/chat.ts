import { Hono } from "hono";
import { actions } from "../actions/index.js";
import type { Database } from "../db/client.js";
import { runAction } from "../core/runner.js";

export function createChatApp(opts: { db: Database }): Hono {
  const app = new Hono();
  app.post("/chat", async (c) => {
    const body = await c.req.json<{ action?: string; input?: unknown }>();
    if (!body.action) {
      return c.json({ ok: false, error: { code: "invalid_input", message: "action is required" } }, 400);
    }
    const result = await runAction(opts.db, actions, body.action, body.input ?? {}, {
      actorId: null,
      requestId: crypto.randomUUID(),
      idempotencyKey: c.req.header("idempotency-key") ?? null,
    });
    return c.json(result);
  });
  return app;
}
