import { Effect, Layer, Result } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { actions } from "../actions/index.js";
import { findAction } from "../core/action.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import openapi from "../generated/openapi.json" with { type: "json" };
import { docsHtml } from "./docs-page.js";
import { type ActorOptions, callerDetails, resolveActor } from "./actor.js";
import { fromLimitedWebHandler } from "./body-limit.js";
import { sendResult } from "./respond.js";

export function httpRoutes(options: ActorOptions) {
  return Layer.mergeAll(
    HttpRouter.add(
      "*",
      "/api/auth/*",
      fromLimitedWebHandler((request) => options.auth.handler(request)),
    ),
    HttpRouter.add("GET", "/openapi.json", HttpServerResponse.jsonUnsafe(openapi)),
    HttpRouter.add("GET", "/docs", HttpServerResponse.text(docsHtml, { contentType: "text/html" })),
    HttpRouter.add(
      "POST",
      "/actions/:name",
      Effect.fn("POST /actions/:name")(function* (request) {
        const { name = "" } = yield* HttpRouter.params;
        const input = yield* Effect.result(request.json);
        // BodyTooLarge must reach the body-limit middleware, which answers 413 too_large.
        if (Result.isFailure(input)) {
          if (input.failure.reason._tag === "RequestParseError" && input.failure.reason.reason === "BodyTooLarge") {
            return yield* input.failure;
          }
          return sendResult(err("invalid_input", "The body must be valid JSON"));
        }

        const headers = new Headers(request.headers);
        const needsActor = findAction(actions, name)?.auth === "session";
        const result = yield* runAction(actions, name, input.success, {
          actorId: needsActor ? yield* Effect.promise(() => resolveActor(headers, options)) : null,
          requestId: headers.get("x-request-id") ?? crypto.randomUUID(),
          idempotencyKey: headers.get("idempotency-key"),
          via: "http",
          ...callerDetails(headers),
        });
        return sendResult(result);
      }),
    ),
    HttpRouter.add("*", "/*", sendResult(err("not_found", "No such route"))),
  );
}
