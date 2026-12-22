import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { ActionDef } from "../core/action.js";
import { httpStatus } from "../core/failures.js";
import type { Result } from "../core/result.js";

/**
 * The output itself with a 200, or a 204 if there is none. A failure is `{ "error": { code, message } }`
 * with its own status. Pass the action that gave the result, so an error it declares gets that status.
 */
export function sendResult(
  result: Result<unknown>,
  action?: Pick<ActionDef, "errors">,
): HttpServerResponse.HttpServerResponse {
  if (!result.ok) {
    return HttpServerResponse.jsonUnsafe({ error: result.error }, { status: httpStatus(result, action?.errors) });
  }
  return result.value == null ? HttpServerResponse.empty() : HttpServerResponse.jsonUnsafe(result.value);
}
