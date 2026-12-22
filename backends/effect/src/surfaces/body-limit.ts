import { Cause, Effect, Option } from "effect";
import * as ByteSize from "effect/ByteSize";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { err, MAX_BODY_BYTES } from "../core/result.js";
import { sendResult } from "./respond.js";

export const tooLarge = err("too_large", `The body must be at most ${MAX_BODY_BYTES} bytes`);

export function isBodyTooLarge(error: unknown): boolean {
  return (
    error instanceof HttpServerError.HttpServerError &&
    error.reason._tag === "RequestParseError" &&
    error.reason.reason === "BodyTooLarge"
  );
}

/** Reads a Web request body, stopping as soon as it exceeds MAX_BODY_BYTES. */
async function requestWithinLimit(request: Request, headers: Headers): Promise<Request | undefined> {
  if (request.body === null) return new Request(request.url, { method: request.method, headers });
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        void reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // The original body is already consumed, so rebuild the request from its URL and headers.
  return new Request(request.url, {
    method: request.method,
    headers,
    body: size === 0 ? undefined : body,
  });
}

/**
 * Hands a Web handler a request whose body is already known to fit in MAX_BODY_BYTES.
 * `HttpEffect.fromWebHandler` streams the body and never consults MaxBodySize. On Bun it also passes
 * on the request as it arrived, so the headers are taken from Effect's, where `clientAddress` has
 * replaced what the caller claims about its address.
 */
export function fromLimitedWebHandler(handler: (request: Request) => Promise<Response>) {
  return Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ headers }) =>
    HttpEffect.fromWebHandler(async (request) => {
      const limited = await requestWithinLimit(request, new Headers(headers));
      if (!limited) return HttpServerResponse.toWeb(sendResult(tooLarge));
      return handler(limited);
    }),
  );
}

/**
 * Refuses a body over MAX_BODY_BYTES. A declared length that is too large gets a 413 at once.
 * Streamed bodies stop being read at the limit, and MaxBodySize failures are reported as too_large.
 */
export const bodyLimit = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const declared = Number(request.headers["content-length"] ?? 0);
      if (declared > MAX_BODY_BYTES) {
        return sendResult(tooLarge);
      }
      return yield* httpEffect.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
        Effect.catchCause((cause) => {
          const error = Cause.findErrorOption(cause);
          if (Option.isSome(error) && isBodyTooLarge(error.value)) return Effect.succeed(sendResult(tooLarge));
          return Effect.failCause(cause);
        }),
      );
    }),
  { global: true },
);
