import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { Data, Effect, Schema } from "effect";
import type { Workflow } from "effect/workflow";
import { toJson } from "./json.js";
import type { ErrorCode } from "./result.js";
import type { ReadDb, TrackedDb } from "./tracked-db.js";

/** An expected failure. Yield it from a handler to stop, roll back and tell the caller why. */
export class ActionFailure extends Data.TaggedError("ActionFailure")<{ code: ErrorCode; message: string }> {}

export function failure(code: ErrorCode, message: string): ActionFailure {
  return new ActionFailure({ code, message });
}

type PlainPayload = Workflow.AnyStructSchema & { EncodingServices: never };
type PlainResult = Schema.Top & { DecodingServices: never };

type BaseContext = { actorId: string | null; requestId: string };

export type ReadContext = BaseContext & { db: ReadDb };

export type WriteContext = BaseContext & {
  db: TrackedDb;
  idempotencyKey: string;
  /** Stores a domain event in the same transaction. The name must be listed in `events`. */
  emit: (event: string, payload: unknown) => void;
  /** Starts a workflow if, and only if, this action commits. One payload key never starts twice. */
  startWorkflow: <Tag extends string, P extends PlainPayload, S extends PlainResult, E extends PlainResult>(
    workflow: Workflow.Workflow<Tag, P, S, E>,
    payload: P["Type"],
  ) => Effect.Effect<void>;
};

type Codec = Schema.ConstraintCodec<unknown, unknown>;

type Describe<I extends Codec, O extends Codec> = {
  name: string;
  description: string;
  input: I;
  output: O;
  events?: string[];
  /** Top-level input and output fields replaced with "[redacted]" in the audit log and the stored replay response. */
  redact?: string[];
  /** Reads are not audited unless this is true. Writes are always audited. */
  auditRead?: boolean;
} & ({ auth: "public" } | { auth: "session"; permission: string });

export type HandlerError = ActionFailure | EffectDrizzleQueryError;

type Handler<C, I extends Codec, O extends Codec> = (
  ctx: C,
  input: I["Type"],
) => Effect.Effect<O["Type"], HandlerError>;

export type ReadSpec<I extends Codec, O extends Codec> = Describe<I, O> & {
  kind: "read";
  handler: Handler<ReadContext, I, O>;
};

export type WriteSpec<I extends Codec, O extends Codec> = Describe<I, O> & {
  kind: "write";
  handler: Handler<WriteContext, I, O>;
};

/** Valid input, bound to the handler that accepts it. */
export type Prepared<C> = { input: unknown; run: (ctx: C) => Effect.Effect<unknown, HandlerError> };

type Described = {
  name: string;
  auth: "public" | "session";
  /** Permission the actor must hold. Null only for public actions. */
  permission: string | null;
  description: string;
  input: Codec;
  output: Codec;
  events: string[];
  redact: string[];
  auditRead: boolean;
};

type Prepare<C> = (raw: unknown) => Effect.Effect<Prepared<C>, ActionFailure>;
export type ReadAction = Described & { kind: "read"; prepare: Prepare<ReadContext> };
export type WriteAction = Described & { kind: "write"; prepare: Prepare<WriteContext> };
export type ActionDef = ReadAction | WriteAction;

function describe<I extends Codec, O extends Codec>(spec: Describe<I, O>): Described {
  return {
    name: spec.name,
    auth: spec.auth,
    permission: spec.auth === "session" ? spec.permission : null,
    description: spec.description,
    input: spec.input,
    output: spec.output,
    events: spec.events ?? [],
    redact: spec.redact ?? [],
    auditRead: spec.auditRead ?? false,
  };
}

function preparer<C, I extends Codec, O extends Codec>(spec: Describe<I, O>, handler: Handler<C, I, O>): Prepare<C> {
  const decode = Schema.decodeUnknownEffect(spec.input);
  const encodeInput = Schema.encodeUnknownEffect(spec.input);
  const encode = Schema.encodeUnknownEffect(spec.output);
  return (raw) =>
    decode(raw).pipe(
      Effect.mapError((error) => failure("invalid_input", error.message)),
      // The input as the action sees it, encoded again: fields the schema does not know are gone,
      // so they neither change the idempotency hash nor reach the audit log.
      Effect.flatMap((input) => Effect.map(Effect.orDie(encodeInput(input)), (encoded) => ({ input, encoded }))),
      Effect.map(({ input, encoded }) => ({
        input: toJson(encoded),
        run: (ctx) =>
          handler(ctx, input).pipe(
            // Encoding also drops fields that the contract does not mention.
            Effect.flatMap((output) => Effect.orDie(encode(output))),
            Effect.map(toJson),
          ),
      })),
    );
}

export function defineAction<I extends Codec, O extends Codec>(spec: ReadSpec<I, O>): ReadAction;
export function defineAction<I extends Codec, O extends Codec>(spec: WriteSpec<I, O>): WriteAction;
export function defineAction<I extends Codec, O extends Codec>(spec: ReadSpec<I, O> | WriteSpec<I, O>): ActionDef {
  return spec.kind === "read"
    ? { ...describe(spec), kind: spec.kind, prepare: preparer(spec, spec.handler) }
    : { ...describe(spec), kind: spec.kind, prepare: preparer(spec, spec.handler) };
}

export type ActionRegistry = Record<string, ActionDef>;

export function actionRegistry(list: ActionDef[]): ActionRegistry {
  const registry = Object.fromEntries(list.map((action) => [action.name, action]));
  if (Object.keys(registry).length !== list.length) throw new Error("two actions share a name");
  return registry;
}

/** Own-property lookup, so names such as "constructor" are unknown rather than inherited. */
export function findAction(actions: ActionRegistry, name: string): ActionDef | undefined {
  return Object.hasOwn(actions, name) ? actions[name] : undefined;
}

export type RunRequest = {
  actorId: string | null;
  requestId: string;
  idempotencyKey: string | null;
  /**
   * Permissions for callers the server itself created, such as workflows and webhooks.
   * When present they replace the permission table. Never fill this from client input.
   */
  grants?: readonly string[];
};
