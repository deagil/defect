import { Effect, Option, Schema } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { actions } from "../actions/index.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import { type ActorOptions, resolveActor } from "./actor.js";
import { sendResult } from "./respond.js";

const Message = Schema.Struct({ action: Schema.String, input: Schema.optionalKey(Schema.Unknown) });

export function chatRoutes(options: ActorOptions) {
  return HttpRouter.add(
    "POST",
    "/chat",
    Effect.fn("POST /chat")(function* (request) {
      const message = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Message)), Effect.option);
      if (Option.isNone(message)) return sendResult(err("invalid_input", "Send { action, input }"));
      const headers = new Headers(request.headers);
      const result = yield* runAction(actions, message.value.action, message.value.input ?? {}, {
        actorId: yield* Effect.promise(() => resolveActor(headers, options)),
        requestId: crypto.randomUUID(),
        idempotencyKey: headers.get("idempotency-key"),
      });
      return sendResult(result);
    }),
  );
}
