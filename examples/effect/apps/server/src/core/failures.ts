import { Schema } from "effect";
import { type AppError, type ErrorCode, errorStatus, isErrorCode, type Result } from "./result.js";

/** Marks each error class as its own type, even when two have the same fields. */
type Brand = { readonly brand: unique symbol };

/** The record does not exist, or the caller may not know that it does. */
export class NotFound extends Schema.TaggedError<NotFound, Brand>()(
  "NotFound",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

/** The record's state does not allow the change. Prefer an error of your own that callers can act on. */
export class Conflict extends Schema.TaggedError<Conflict, Brand>()(
  "Conflict",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The caller holds the action's permission, but may not do this. Needs no declaring. */
export class Forbidden extends Schema.TaggedError<Forbidden, Brand>()(
  "Forbidden",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {}

/** The input has the right shape but makes no sense. Needs no declaring. */
export class InvalidInput extends Schema.TaggedError<InvalidInput, Brand>()(
  "InvalidInput",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

/** `yield* notFound("Invoice", id)`, for an action with `errors: [NotFound]`. */
export const notFound = (what: string, id: string) => new NotFound({ message: `${what} ${id} was not found` });

/**
 * An error an action declares: a `Schema.TaggedError` class. Set `httpApiStatus` where the class is
 * defined. Without one it is 409. Give it a `message` for people to read. Its other fields reach the
 * caller as `details`.
 */
export type ErrorClass = Schema.ConstraintCodec<{ readonly _tag: string; readonly message: string }, unknown> & {
  readonly fields: Schema.Struct.Fields;
  new (...args: never[]): { readonly _tag: string; readonly message: string };
};

const standard: readonly { type: ErrorClass; code: ErrorCode }[] = [
  { type: NotFound, code: "not_found" },
  { type: Conflict, code: "conflict" },
  { type: Forbidden, code: "forbidden" },
  { type: InvalidInput, code: "invalid_input" },
];

/** The name callers see: `not_found` and the like for dstack's own errors, and the class's tag for an app's. */
function errorCode(type: ErrorClass): string {
  return standard.find((each) => each.type === type)?.code ?? errorTag(type);
}

function errorTag(type: ErrorClass): string {
  const identifier = Schema.resolveAnnotations(type)?.identifier;
  if (typeof identifier !== "string") throw new Error("an action's errors must be Schema.TaggedError classes");
  return identifier;
}

function declaredStatus(type: ErrorClass): number {
  const status = Schema.resolveAnnotations(type)?.["httpApiStatus"];
  return typeof status === "number" ? status : 409;
}

/** The fields an error adds to its message, as a schema. Null if it has none. */
function detailsSchema(type: ErrorClass): Schema.ConstraintCodec<unknown, unknown> | null {
  const details = Object.fromEntries(
    Object.entries(type.fields).filter(([name]) => name !== "_tag" && name !== "message"),
  );
  if (Object.keys(details).length === 0) return null;
  // `ErrorClass` needs no services to encode, so neither do its fields.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return Schema.Struct(details) as unknown as Schema.ConstraintCodec<unknown, unknown>;
}

/** What to tell the caller, or null for a failure the action did not declare, which is a bug. */
export function toAppError(error: unknown, declared: readonly ErrorClass[]): AppError | null {
  const known = [...standard.map((each) => each.type), ...declared].find((type) => error instanceof type);
  if (!known || !(error instanceof Error)) return null;
  const details = detailsSchema(known);
  return {
    code: errorCode(known),
    message: error.message || errorCode(known),
    ...(details ? { details: Schema.encodeUnknownSync(details)(error) } : {}),
  };
}

/** The HTTP status for a result, given the errors its action declares. */
export function httpStatus(result: Result<unknown>, declared: readonly ErrorClass[] = []): number {
  if (result.ok) return 200;
  const { code } = result.error;
  if (isErrorCode(code)) return errorStatus[code];
  const type = declared.find((each) => errorCode(each) === code);
  return type ? declaredStatus(type) : errorStatus.internal;
}

/** An app's own errors among those an action declares, for the generated contracts. */
export function ownErrors(declared: readonly ErrorClass[]) {
  return declared
    .filter((type) => !standard.some((each) => each.type === type))
    .map((type) => ({ code: errorCode(type), status: declaredStatus(type), details: detailsSchema(type) }));
}

/** Two errors callers could not tell apart. */
export function assertDistinct(action: string, declared: readonly ErrorClass[]): void {
  const codes = declared.map(errorCode);
  const clash = codes.find((code, index) => codes.indexOf(code) !== index);
  if (clash) throw new Error(`${action} declares two errors called ${clash}`);
}
