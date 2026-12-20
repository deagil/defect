import { Effect, Layer, Option } from "effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { actions } from "../actions/index.js";
import { findAction } from "../core/action.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import openapi from "../generated/openapi.json" with { type: "json" };
import { type ActorOptions, resolveActor } from "./actor.js";
import { sendResult } from "./respond.js";

const docsHtml = `<!doctype html>
<html>
  <head><title>API docs</title></head>
  <body>
    <div id="app"></div>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1"></script>
    <script>Scalar.createApiReference("#app", { url: "/openapi.json", hideClientButton: true });</script>
  </body>
</html>`;

export function httpRoutes(options: ActorOptions) {
  return Layer.mergeAll(
    HttpRouter.add("*", "/api/auth/*", HttpEffect.fromWebHandler((request) => options.auth.handler(request))),
    HttpRouter.add("GET", "/openapi.json", HttpServerResponse.jsonUnsafe(openapi)),
    HttpRouter.add("GET", "/docs", HttpServerResponse.text(docsHtml, { contentType: "text/html" })),
    HttpRouter.add(
      "POST",
      "/actions/:name",
      Effect.fn("POST /actions/:name")(function* (request) {
        const { name = "" } = yield* HttpRouter.params;
        const input = yield* Effect.option(request.json);
        if (Option.isNone(input)) return sendResult(err("invalid_input", "The body must be valid JSON"));

        const headers = new Headers(request.headers);
        const needsActor = findAction(actions, name)?.auth === "session";
        const result = yield* runAction(actions, name, input.value, {
          actorId: needsActor ? yield* Effect.promise(() => resolveActor(headers, options)) : null,
          requestId: headers.get("x-request-id") ?? crypto.randomUUID(),
          idempotencyKey: headers.get("idempotency-key"),
        });
        return sendResult(result);
      }),
    ),
    HttpRouter.add("*", "/*", sendResult(err("not_found", "No such route"))),
  );
}
