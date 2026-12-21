import { Effect, Layer, Result } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { actions } from "../actions/index.js";
import { findAction } from "../core/action.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import openapi from "../generated/openapi.json" with { type: "json" };
// dstack:feature docs
import { docsHtml } from "./docs-page.js";
// dstack:end docs
// dstack:multi-tenant
import { callerOrg } from "./actor.js";
// dstack:end multi-tenant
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
    // dstack:feature docs
    HttpRouter.add("GET", "/docs", HttpServerResponse.text(docsHtml, { contentType: "text/html" })),
    // dstack:end docs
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
        const actorId = needsActor ? yield* Effect.promise(() => resolveActor(headers, options)) : null;
        const result = yield* runAction(actions, name, input.success, {
          actorId,
          // dstack:multi-tenant
          orgId: yield* Effect.promise(() => callerOrg(headers, actorId, options)),
          // dstack:end multi-tenant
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
