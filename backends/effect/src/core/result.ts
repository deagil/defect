export const errorStatus = {
  invalid_input: 400,
  idempotency_required: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  result_too_large: 422,
  rate_limited: 429,
  internal: 500,
  deadline_exceeded: 504,
} as const;

/** The largest request body any surface accepts. */
export const MAX_BODY_BYTES = 1024 * 1024;

/**
 * The largest result of a read, as JSON. About 25,000 tokens, which is as much as many agents take in
 * from one call. An action can set its own with `maxResultBytes`.
 */
export const MAX_RESULT_BYTES = 100 * 1024;

export type ErrorCode = keyof typeof errorStatus;

/** `code` is one of `ErrorCode`, or the name of an error the action declares. `details` are that error's fields. */
export type AppError = { code: string; message: string; details?: unknown };

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err<T = never>(code: ErrorCode, message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

/** Too many calls. `retryAfter` is in seconds, and is also sent as the `Retry-After` header. */
export function rateLimited(retryAfter: number): AppError & { details: { retryAfter: number } } {
  const message = `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}`;
  return { code: "rate_limited" satisfies ErrorCode, message, details: { retryAfter } };
}

export const isErrorCode = (code: string): code is ErrorCode => Object.hasOwn(errorStatus, code);
