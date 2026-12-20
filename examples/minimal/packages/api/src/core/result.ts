export const errorStatus = {
  invalid_input: 400,
  idempotency_required: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  internal: 500,
  deadline_exceeded: 504,
} as const;

export type ErrorCode = keyof typeof errorStatus;

export type AppError = { code: ErrorCode; message: string };

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err<T = never>(code: ErrorCode, message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

export function httpStatus(result: Result<unknown>): 200 | (typeof errorStatus)[ErrorCode] {
  return result.ok ? 200 : errorStatus[result.error.code];
}
