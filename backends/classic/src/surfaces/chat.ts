import { Hono } from "hono";
import { z } from "zod";
import { actions } from "../actions/index.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import type { Database } from "../db/client.js";
// dstack:multi-tenant
import { callerOrg } from "./actor.js";
// dstack:end multi-tenant
import { type ActorOptions, callerDetails, resolveActor } from "./actor.js";
import { sendResult } from "./http.js";

const Message = z.object({ action: z.string(), input: z.unknown().optional() });

export function createChatApp(options: ActorOptions & { db: Database }): Hono {
  const app = new Hono();
  app.post("/chat", async (c) => {
    const message = Message.safeParse(await c.req.json().catch(() => null));
    if (!message.success) return sendResult(c, err("invalid_input", "Send { action, input }"));
    const actorId = await resolveActor(c.req.raw.headers, options);
    const result = await runAction(options.db, actions, message.data.action, message.data.input ?? {}, {
      actorId,
      // dstack:multi-tenant
      orgId: await callerOrg(c.req.raw.headers, actorId, options),
      // dstack:end multi-tenant
      requestId: crypto.randomUUID(),
      idempotencyKey: c.req.header("idempotency-key") ?? null,
      via: "http",
      ...callerDetails(c.req.raw.headers),
    });
    return sendResult(c, result);
  });
  return app;
}
