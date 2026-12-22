import { Effect, Option, Result, Schema } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { actions } from "../actions/index.js";
import { findAction } from "../core/action.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
// dstack:multi-tenant
import { callerOrg } from "./actor.js";
// dstack:end multi-tenant
import { type ActorOptions, callerDetails, resolveActor } from "./actor.js";
import { sendResult } from "./respond.js";

const Message = Schema.Struct({ action: Schema.String, input: Schema.optionalKey(Schema.Unknown) });

export function chatRoutes(options: ActorOptions) {
  return HttpRouter.add(
    "POST",
    "/chat",
    Effect.fn("POST /chat")(function* (request) {
      const parsed = yield* Effect.result(request.json);
      // BodyTooLarge must reach the body-limit middleware, which answers 413 too_large.
      if (Result.isFailure(parsed)) {
        if (parsed.failure.reason._tag === "RequestParseError" && parsed.failure.reason.reason === "BodyTooLarge") {
          return yield* parsed.failure;
        }
        return sendResult(err("invalid_input", "Send { action, input }"));
      }
      const message = yield* Effect.option(Schema.decodeUnknownEffect(Message)(parsed.success));
      if (Option.isNone(message)) return sendResult(err("invalid_input", "Send { action, input }"));
      const headers = new Headers(request.headers);
      const actorId = yield* Effect.promise(() => resolveActor(headers, options));
      const result = yield* runAction(actions, message.value.action, message.value.input ?? {}, {
        actorId,
        // dstack:multi-tenant
        orgId: yield* Effect.promise(() => callerOrg(headers, actorId, options)),
        // dstack:end multi-tenant
        requestId: crypto.randomUUID(),
        idempotencyKey: headers.get("idempotency-key"),
        credential: "session",
        via: "http",
        ...callerDetails(headers),
      });
      return sendResult(result, findAction(actions, message.value.action));
    }),
  );
}
