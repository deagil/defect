import { Hono } from "hono";
import { actions } from "../actions/index.js";
import type { Database } from "../db/client.js";
import { runAction } from "../core/runner.js";

export function createWebhookApp(opts: { db: Database }): Hono {
  const app = new Hono();
  app.post("/webhooks/:name", async (c) => {
    const deliveryId = c.req.header("x-delivery-id");
    if (!deliveryId) {
      return c.json({ ok: false, error: { code: "invalid_input", message: "x-delivery-id is required" } }, 400);
    }
    const input = await c.req.json().catch(() => ({}));
    const result = await runAction(opts.db, actions, c.req.param("name"), input, {
      actorId: null,
      requestId: deliveryId,
      idempotencyKey: `webhook:${deliveryId}`,
    });
    return c.json(result);
  });
  return app;
}
