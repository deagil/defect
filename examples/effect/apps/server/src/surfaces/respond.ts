import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { httpStatus, type Result } from "../core/result.js";

export function sendResult(result: Result<unknown>): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.jsonUnsafe(result, { status: httpStatus(result) });
}
