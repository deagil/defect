export const errorStatus = {
  invalid_input: 400,
  idempotency_required: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  internal: 500,
  deadline_exceeded: 504,
} as const;

/** The largest request body any surface accepts. */
export const MAX_BODY_BYTES = 1024 * 1024;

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

export const isErrorCode = (code: string): code is ErrorCode => Object.hasOwn(errorStatus, code);
