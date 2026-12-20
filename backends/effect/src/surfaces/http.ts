import { Effect } from "effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actions } from "../actions/index.js";
import type { Auth } from "../auth.js";
import { runAction } from "../core/runner.js";
import type pg from "pg";

const generatedDir = join(dirname(fileURLToPath(import.meta.url)), "../generated");

const docsHtml = `<!doctype html>
<html>
  <head><title>API docs</title></head>
  <body>
    <div id="app"></div>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
    <script>
      Scalar.createApiReference("#app", { url: "/openapi.json", hideClientButton: true });
    </script>
  </body>
</html>`;

export function httpRoutes(opts: { pool: pg.Pool; auth: Auth; testAuth: boolean }) {
  return [
    HttpRouter.add(
      "*",
      "/api/auth/*",
      HttpEffect.fromWebHandler((request) => opts.auth.handler(request)),
    ),
    HttpRouter.add("GET", "/openapi.json", () =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe(JSON.parse(readFileSync(join(generatedDir, "openapi.json"), "utf8"))),
      ),
    ),
    HttpRouter.add("GET", "/docs", HttpServerResponse.text(docsHtml, { contentType: "text/html" })),
    HttpRouter.add("POST", "/actions/:name", () =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const name = request.url.split("/").pop() ?? "";
        const input = yield* request.json;
        const actorHeader = opts.testAuth ? request.headers["x-dstack-actor"] : undefined;
        const result = yield* Effect.promise(() =>
          runAction(opts.pool, actions, name, input, {
            actorId: typeof actorHeader === "string" ? actorHeader : null,
            requestId: crypto.randomUUID(),
            idempotencyKey: request.headers["idempotency-key"] ?? null,
          }),
        );
        return HttpServerResponse.jsonUnsafe(result);
      }),
    ),
  ];
}
