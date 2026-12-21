import { Hono } from "hono";
import { actions } from "../actions/index.js";
import type { ActionRegistry } from "../core/action.js";
import { reportError } from "../core/errors.js";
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
    const body = await c.req.text();
    let delivery: ReturnType<WebhookSource["verify"]>;
    try {
      delivery = source?.verify(body, c.req.raw.headers) ?? null;
    } catch (error) {
      await reportError({ source: "webhook", sourceRef: name, error });
      return sendResult(c, err("internal", "Something went wrong"));
    }
    // Unknown sources and bad signatures look the same from outside.
    if (!source || !delivery) return sendResult(c, err("unauthenticated", "Invalid webhook signature"));

    const result = await runAction(options.db, options.actions ?? actions, source.action, delivery.input, {
      actorId: `webhook:${name}`,
      requestId: delivery.id,
      idempotencyKey: delivery.id,
      grants: source.permissions,
      // dstack:multi-tenant
      orgId: source.orgId(delivery),
      // dstack:end multi-tenant
      via: "webhook",
      viaRef: `${name}:${delivery.id}`,
    });
    return sendResult(c, result);
  });
  return app;
}
