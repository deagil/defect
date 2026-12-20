export type AppError = {
  code:
    | "invalid_input"
    | "unauthenticated"
    | "not_found"
    | "conflict"
    | "idempotency_required"
    | "deadline_exceeded"
    | "internal";
  message: string;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err<T = never>(code: AppError["code"], message: string): Result<T> {
  return { ok: false, error: { code, message } };
}
