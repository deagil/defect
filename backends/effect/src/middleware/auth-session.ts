import { Context, Effect, Layer } from "effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type { Auth } from "../auth.js";

export class AuthSession extends Context.Service<AuthSession, { actorId: string | null }>()(
  "dstack/AuthSession",
) {}

export function authSessionLayer(auth: Auth, testAuth: boolean) {
  return Layer.effect(
    AuthSession,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value === "string") headers.set(key, value);
      }
      if (testAuth) {
        const actor = headers.get("x-dstack-actor");
        if (actor) return { actorId: actor };
      }
      const session = yield* Effect.promise(() => auth.api.getSession({ headers }));
      return { actorId: session?.user.id ?? null };
    }),
  );
}
