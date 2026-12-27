import { Effect, Layer, Option, Result, Schema } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { ActionDef, ActionRegistry } from "../core/action.js";
import { InvalidInput } from "../core/failures.js";
import { actionRoutes, type Call, unknownInputs } from "../core/http-api.js";
import { err } from "../core/result.js";
import { inUrl, parseRoute } from "../core/route.js";
import { runAction } from "../core/runner.js";
import openapi from "../generated/openapi.json" with { type: "json" };
// defect:feature docs
import { docsHtml } from "./docs-page.js";
// defect:end docs
// defect:multi-tenant
import { callerOrg } from "./actor.js";
// defect:end multi-tenant
import { type ActorOptions, callerDetails, resolveActor } from "./actor.js";
import { fromLimitedWebHandler, isBodyTooLarge, tooLarge } from "./body-limit.js";
import { sendResult } from "./respond.js";

/** The inputs of one call: the path and the query as `HttpApi` decoded them, and the body as it was sent. */
const readInput = Effect.fn("readInput")(function* (action: ActionDef, { params, query, request }: Call) {
  const fromUrl = yield* Effect.orDie(encodeSome(action, { ...params, ...query }));
  if (inUrl(parseRoute(action.http).method)) return fromUrl;
  const text = yield* request.text;
  // Every field of the body may be optional, so no body is an empty one.
  const body = yield* Effect.option(Effect.try((): unknown => (text === "" ? {} : JSON.parse(text))));
  if (Option.isNone(body) || typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) {
    return yield* new InvalidInput({ message: "The body must be a JSON object" });
  }
  const inPath = Object.keys(fromUrl).filter((key) => Object.hasOwn(Object(body.value), key));
  if (inPath.length > 0) return yield* new InvalidInput({ message: `Send ${inPath.join(", ")} in the path only` });
  const input = { ...body.value, ...fromUrl };
  const unknown = unknownInputs(action, input);
  if (unknown) return yield* new InvalidInput({ message: unknown });
  return input;
});

/** Back to JSON, which is what the runner takes from every surface. */
function encodeSome(action: ActionDef, values: Record<string, unknown>) {
  const fields = Object.entries(action.input.fields).filter(([key]) => key in values);
  // An action's input needs no services to encode, so neither do its fields.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const schema = Schema.Struct(Object.fromEntries(fields)) as unknown as Schema.ConstraintCodec<object, object>;
  return Schema.encodeUnknownEffect(schema)(values);
}

/** Runs the action behind a route, and answers with its output or its error. */
const answer = <R>(options: ActorOptions, actions: ActionRegistry<R>) =>
  Effect.fn("answer")(function* (action: ActionDef, call: Call) {
    const headers = new Headers(call.request.headers);
    // A public action is told who is signed in too, so that people see what their own rules show them.
    const actorId = yield* Effect.promise(() => resolveActor(headers, options));
    if (action.auth === "session" && !actorId) return sendResult(err("unauthenticated", "Sign in required"));
    const input = yield* Effect.result(readInput(action, call));
    if (Result.isFailure(input)) {
      if (input.failure instanceof InvalidInput) return sendResult(err("invalid_input", input.failure.message));
      // `HttpApi` would answer this itself, with no body, before the body-limit middleware sees it.
      if (isBodyTooLarge(input.failure)) return sendResult(tooLarge);
      return yield* input.failure;
    }
    const result = yield* runAction(actions, action.name, input.success, {
      actorId,
      // defect:multi-tenant
      orgId: yield* Effect.promise(() => callerOrg(headers, actorId, options)),
      // defect:end multi-tenant
      requestId: headers.get("x-request-id") ?? crypto.randomUUID(),
      idempotencyKey: headers.get("idempotency-key"),
      credential: "session",
      linkSecret: headers.get("x-defect-link"),
      via: "http",
      ...callerDetails(headers),
    });
    return sendResult(result, action);
  });

export function httpRoutes<R>(options: ActorOptions & { actions: ActionRegistry<R> }) {
  const { actions } = options;
  return Layer.mergeAll(
    HttpRouter.add(
      "*",
      "/api/auth/*",
      fromLimitedWebHandler((request) => options.auth.handler(request)),
    ),
    HttpRouter.add("GET", "/openapi.json", HttpServerResponse.jsonUnsafe(openapi)),
    // defect:feature docs
    HttpRouter.add("GET", "/docs", HttpServerResponse.text(docsHtml, { contentType: "text/html" })),
    // defect:end docs
    actionRoutes(Object.values(actions), answer(options, actions)),
    HttpRouter.add("*", "/*", sendResult(err("not_found", "No such route"))),
  );
}
