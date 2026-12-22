import { Effect } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { type ActionRegistry, findAction } from "../core/action.js";
import { reportError } from "../core/errors.js";
import { err } from "../core/result.js";
import { runAction } from "../core/runner.js";
import { sendResult } from "./respond.js";
import type { webhookSources } from "./webhook-sources.js";

export function webhookRoutes<R>(options: { sources: typeof webhookSources; actions: ActionRegistry<R> }) {
  const { sources, actions } = options;
  return HttpRouter.add(
    "POST",
    "/webhooks/:source",
    Effect.fn("POST /webhooks/:source")(function* (request) {
      const { source: name = "" } = yield* HttpRouter.params;
      const source = Object.hasOwn(sources, name) ? sources[name] : undefined;
      const body = yield* request.text;
      const verified = yield* Effect.try(() => source?.verify(body, new Headers(request.headers)) ?? null).pipe(
        Effect.map((delivery) => ({ delivery })),
        Effect.catch((failure) =>
          Effect.promise(() => reportError({ source: "webhook", sourceRef: name, error: failure.cause })).pipe(
            Effect.as(undefined),
          ),
        ),
      );
      if (!verified) return sendResult(err("internal", "Something went wrong"));
      const { delivery } = verified;
      // Unknown sources and bad signatures look the same from outside.
      if (!source || !delivery) return sendResult(err("unauthenticated", "Invalid webhook signature"));

      const result = yield* runAction(actions, source.action, delivery.input, {
        actorId: `webhook:${name}`,
        requestId: delivery.id,
        idempotencyKey: delivery.id,
        grants: source.permissions,
        // dstack:multi-tenant
        orgId: source.orgId(delivery),
        // dstack:end multi-tenant
        via: "webhook",
        viaRef: `${name}:${delivery.id}`,
      });
      return sendResult(result, findAction(actions, source.action));
    }),
  );
}
