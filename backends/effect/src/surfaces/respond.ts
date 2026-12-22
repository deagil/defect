import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { ActionDef } from "../core/action.js";
import { httpStatus } from "../core/failures.js";
import type { AppError, Result } from "../core/result.js";

/** When to come back, for a client that knows only HTTP. */
function retryAfter({ code, details }: AppError): Record<string, string> {
  if (code !== "rate_limited" || typeof details !== "object" || details === null) return {};
  return { "retry-after": String(Reflect.get(details, "retryAfter")) };
}

/**
 * The output itself with a 200, or a 204 if there is none. A failure is `{ "error": { code, message } }`
 * with its own status. Pass the action that gave the result, so an error it declares gets that status.
 */
export function sendResult(
  result: Result<unknown>,
  action?: Pick<ActionDef, "errors">,
): HttpServerResponse.HttpServerResponse {
  if (!result.ok) {
    return HttpServerResponse.jsonUnsafe(
      { error: result.error },
      { status: httpStatus(result, action?.errors), headers: retryAfter(result.error) },
    );
  }
  return result.value == null ? HttpServerResponse.empty() : HttpServerResponse.jsonUnsafe(result.value);
}
