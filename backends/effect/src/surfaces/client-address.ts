import { Effect, Option } from "effect";
import * as Headers from "effect/http/Headers";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type { IpNetwork } from "effect/net";
import { log } from "../core/log.js";

const FORWARDED = "x-forwarded-for";

/**
 * Works out who is calling, and leaves that one address in `x-forwarded-for`, which is where
 * `callerDetails` and better-auth look. Anyone can send that header, so what arrived in it only
 * counts when the connection comes from a proxy in TRUSTED_PROXIES.
 */
export function clientAddress(trustedProxies: readonly IpNetwork.IpNetwork[]) {
  const applyForwarded = HttpMiddleware.xForwardedHeaders({ trustedProxies });
  let warned = false;
  return HttpRouter.middleware(
    (httpEffect) =>
      Effect.gen(function* () {
        const original = yield* HttpServerRequest.HttpServerRequest;
        const sent = original.headers[FORWARDED];
        const withAddress = Effect.updateService(httpEffect, HttpServerRequest.HttpServerRequest, (request) => {
          const address = Option.getOrUndefined(request.remoteAddress);
          if (sent !== undefined && address === Option.getOrUndefined(original.peerAddress) && !warned) {
            warned = true;
            log("warn", `${FORWARDED} was ignored. If a proxy of yours sent it, add its address to TRUSTED_PROXIES`, {
              from: address,
            });
          }
          const headers =
            address === undefined
              ? Headers.remove(request.headers, FORWARDED)
              : Headers.set(request.headers, FORWARDED, address);
          return request.modify({ headers });
        });
        return yield* applyForwarded(withAddress);
      }),
    { global: true },
  );
}
