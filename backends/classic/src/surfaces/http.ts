import { Scalar } from "@scalar/hono-api-reference";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actions } from "../actions/index.js";
import type { Auth } from "../auth.js";
import type { Database } from "../db/client.js";
import { runAction } from "../core/runner.js";

const generatedDir = join(dirname(fileURLToPath(import.meta.url)), "../generated");

export function createHttpApp(opts: {
  db: Database;
  auth: Auth;
  testAuth: boolean;
}): Hono {
  const app = new Hono();

  app.on(["GET", "POST"], "/api/auth/*", (c) => opts.auth.handler(c.req.raw));

  app.get("/openapi.json", (c) => {
    const body = readFileSync(join(generatedDir, "openapi.json"), "utf8");
    return c.body(body, 200, { "content-type": "application/json" });
  });

  app.get(
    "/docs",
    Scalar({
      url: "/openapi.json",
      hideClientButton: true,
    }),
  );

  app.post("/actions/:name", async (c) => {
    const name = c.req.param("name");
    const input = await c.req.json().catch(() => ({}));
    const actorId = await resolveActor(c.req.raw, opts);
    const result = await runAction(opts.db, actions, name, input, {
      actorId,
      requestId: c.req.header("x-request-id") ?? crypto.randomUUID(),
      idempotencyKey: c.req.header("idempotency-key") ?? null,
    });
    return c.json(result, result.ok ? 200 : statusFor(result.error.code));
  });

  return app;
}

async function resolveActor(
  request: Request,
  opts: { auth: Auth; testAuth: boolean },
): Promise<string | null> {
  if (opts.testAuth) {
    const header = request.headers.get("x-dstack-actor");
    if (header) return header;
  }
  const session = await opts.auth.api.getSession({ headers: request.headers });
  return session?.user.id ?? null;
}

function statusFor(code: string): 400 | 401 | 404 | 409 {
  switch (code) {
    case "unauthenticated":
      return 401;
    case "not_found":
      return 404;
    case "conflict":
      return 409;
    case "invalid_input":
    case "idempotency_required":
    case "deadline_exceeded":
    case "internal":
      return 400;
    default:
      return 400;
  }
}
