import { Effect } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { actions as appActions } from "../actions/index.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import { sendResult } from "./respond.js";
import { webhookSources } from "./webhook-sources.js";

export function webhookRoutes({ sources = webhookSources, actions = appActions } = {}) {
  return HttpRouter.add(
    "POST",
    "/webhooks/:source",
    Effect.fn("POST /webhooks/:source")(function* (request) {
      const { source: name = "" } = yield* HttpRouter.params;
      const source = Object.hasOwn(sources, name) ? sources[name] : undefined;
      const delivery = source?.verify(yield* request.text, new Headers(request.headers));
      // Unknown sources and bad signatures look the same from outside.
      if (!source || !delivery) return sendResult(err("unauthenticated", "Invalid webhook signature"));

      const result = yield* runAction(actions, source.action, delivery.input, {
        actorId: `webhook:${name}`,
        requestId: delivery.id,
        idempotencyKey: delivery.id,
        grants: source.permissions,
        via: "webhook",
        viaRef: `${name}:${delivery.id}`,
      });
      return sendResult(result);
    }),
  );
}
