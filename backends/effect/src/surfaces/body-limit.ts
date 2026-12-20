import { Effect } from "effect";
import * as ByteSize from "effect/ByteSize";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import { err, MAX_BODY_BYTES } from "../core/result.js";
import { sendResult } from "./respond.js";

/**
 * Refuses a body over MAX_BODY_BYTES. A declared length that is too large gets a 413 at once; a
 * body sent without one stops being read at the limit, and the surface reports it as invalid.
 */
export const bodyLimit = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const declared = Number(request.headers["content-length"] ?? 0);
      if (declared > MAX_BODY_BYTES) {
        return sendResult(err("too_large", `The body must be at most ${MAX_BODY_BYTES} bytes`));
      }
      return yield* httpEffect.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
      );
    }),
  { global: true },
);
