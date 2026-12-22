import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { ActionDef } from "../core/action.js";
import { httpStatus } from "../core/failures.js";
import type { Result } from "../core/result.js";

/** Pass the action that gave the result, so an error it declares gets its own status. */
export function sendResult(
  result: Result<unknown>,
  action?: Pick<ActionDef, "errors">,
): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.jsonUnsafe(result, { status: httpStatus(result, action?.errors) });
}
