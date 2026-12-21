import { type Context, Hono } from "hono";
import { actions } from "../actions/index.js";
import { findAction } from "../core/action.js";
import { err, httpStatus, type Result } from "../core/result.js";
import { runAction } from "../core/runner.js";
import type { Database } from "../db/client.js";
import openapi from "../generated/openapi.json" with { type: "json" };
// dstack:feature docs
import { docsHtml } from "./docs-page.js";
// dstack:end docs
// dstack:multi-tenant
import { callerOrg } from "./actor.js";
// dstack:end multi-tenant
import { type ActorOptions, callerDetails, resolveActor } from "./actor.js";

export function sendResult(c: Context, result: Result<unknown>): Response {
  return c.json(result, httpStatus(result));
}

const invalidJson = Symbol("invalid JSON");

export function createHttpApp(options: ActorOptions & { db: Database }): Hono {
  const app = new Hono();

  app.on(["GET", "POST"], "/api/auth/*", (c) => options.auth.handler(c.req.raw));
  app.get("/openapi.json", (c) => c.json(openapi));
  // dstack:feature docs
  app.get("/docs", (c) => c.html(docsHtml));
  // dstack:end docs

  app.post("/actions/:name", async (c) => {
    const name = c.req.param("name");
    const input: unknown = await c.req.json().catch(() => invalidJson);
    if (input === invalidJson) return sendResult(c, err("invalid_input", "The body must be valid JSON"));

    const needsActor = findAction(actions, name)?.auth === "session";
    const actorId = needsActor ? await resolveActor(c.req.raw.headers, options) : null;
    const result = await runAction(options.db, actions, name, input, {
      actorId,
      // dstack:multi-tenant
      orgId: await callerOrg(c.req.raw.headers, actorId, options),
      // dstack:end multi-tenant
      requestId: c.req.header("x-request-id") ?? crypto.randomUUID(),
      idempotencyKey: c.req.header("idempotency-key") ?? null,
      via: "http",
      ...callerDetails(c.req.raw.headers),
    });
    return sendResult(c, result);
  });

  return app;
}
