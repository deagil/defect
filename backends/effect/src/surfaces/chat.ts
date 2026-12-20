import { Effect } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { actions } from "../actions/index.js";
import { runAction } from "../core/runner.js";
import type pg from "pg";

export function chatRoutes(opts: { pool: pg.Pool }) {
  return HttpRouter.add("POST", "/chat", () =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = (yield* request.json) as { action?: string; input?: unknown };
      if (!body.action) {
        return HttpServerResponse.jsonUnsafe(
          { ok: false, error: { code: "invalid_input", message: "action is required" } },
          { status: 400 },
        );
      }
      const result = yield* Effect.promise(() =>
        runAction(opts.pool, actions, body.action ?? "", body.input ?? {}, {
          actorId: null,
          requestId: crypto.randomUUID(),
          idempotencyKey: request.headers["idempotency-key"] ?? null,
        }),
      );
      return HttpServerResponse.jsonUnsafe(result);
    }),
  );
}
