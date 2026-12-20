import { Effect } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { actions } from "../actions/index.js";
import { runAction } from "../core/runner.js";
import type pg from "pg";

export function webhookRoutes(opts: { pool: pg.Pool }) {
  return HttpRouter.add("POST", "/webhooks/:name", () =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const deliveryId = request.headers["x-delivery-id"];
      if (!deliveryId) {
        return HttpServerResponse.jsonUnsafe(
          { ok: false, error: { code: "invalid_input", message: "x-delivery-id is required" } },
          { status: 400 },
        );
      }
      const name = request.url.split("/").pop() ?? "";
      const input = yield* request.json;
      const result = yield* Effect.promise(() =>
        runAction(opts.pool, actions, name, input, {
          actorId: null,
          requestId: deliveryId,
          idempotencyKey: `webhook:${deliveryId}`,
        }),
      );
      return HttpServerResponse.jsonUnsafe(result);
    }),
  );
}
