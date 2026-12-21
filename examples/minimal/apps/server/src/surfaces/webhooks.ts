import { Hono } from "hono";
import { actions } from "../actions/index.js";
import type { ActionRegistry } from "../core/action.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import type { Database } from "../db/client.js";
import { sendResult } from "./http.js";
import type { WebhookSource } from "./webhook-source.js";
import { webhookSources } from "./webhook-sources.js";

export function createWebhookApp(options: {
  db: Database;
  sources?: Record<string, WebhookSource>;
  actions?: ActionRegistry;
}): Hono {
  const sources = options.sources ?? webhookSources;
  const app = new Hono();
  app.post("/webhooks/:source", async (c) => {
    const name = c.req.param("source");
    const source = Object.hasOwn(sources, name) ? sources[name] : undefined;
    const delivery = source?.verify(await c.req.text(), c.req.raw.headers);
    // Unknown sources and bad signatures look the same from outside.
    if (!source || !delivery) return sendResult(c, err("unauthenticated", "Invalid webhook signature"));

    const result = await runAction(options.db, options.actions ?? actions, source.action, delivery.input, {
      actorId: `webhook:${name}`,
      requestId: delivery.id,
      idempotencyKey: delivery.id,
      grants: source.permissions,
      via: "webhook",
      viaRef: `${name}:${delivery.id}`,
    });
    return sendResult(c, result);
  });
  return app;
}
