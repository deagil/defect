import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { Data, Effect, Schema } from "effect";
import type { Via } from "../db/platform-schema.js";
import { toJson } from "./json.js";
import type { ErrorCode } from "./result.js";
import type { ReadDb, TrackedDb } from "./tracked-db.js";
// dstack:feature workflows
import type { WorkflowEngine } from "effect/workflow";
// dstack:end workflows

/** An expected failure. Yield it from a handler to stop, roll back and tell the caller why. */
export class ActionFailure extends Data.TaggedError("ActionFailure")<{ code: ErrorCode; message: string }> {}

export function failure(code: ErrorCode, message: string): ActionFailure {
  return new ActionFailure({ code, message });
}

/**
 * The standard failure for a record that does not exist: `yield* notFound("Invoice", id)`.
 * @public Apps call this from their actions.
 */
export function notFound(what: string, id: string): ActionFailure {
  return failure("not_found", `${what} ${id} was not found`);
}

/**
 * The standard failure for a record whose state does not allow the change.
 * @public Apps call this from their actions.
 */
export function conflict(message: string): ActionFailure {
  return failure("conflict", message);
}

// dstack:feature workflows
/** What an action needs in order to start a workflow. `defineWorkflow` makes one. */
export type WorkflowRef<Input> = {
  name: string;
  /** Starts a run, detached, and returns its id. A run with the same key is not started again. */
  // dstack:multi-tenant
  start: (input: Input, orgId: string | null) => Effect.Effect<string, never, WorkflowEngine.WorkflowEngine>;
  // dstack:end multi-tenant
  // dstack:single-tenant
  // start: (input: Input) => Effect.Effect<string, never, WorkflowEngine.WorkflowEngine>;
  // dstack:end single-tenant
};
// dstack:end workflows

/** The actor is a string in session actions, because the runner refuses them without one. */
type BaseContext<Actor> = {
  actorId: Actor;
  // dstack:multi-tenant
  /** The organisation the call acts in. `ctx.db` is limited to it. */
  orgId: Actor;
  // dstack:end multi-tenant
  requestId: string;
};

export type ReadContext<Actor extends string | null = string | null> = BaseContext<Actor> & { db: ReadDb };

export type WriteContext<Actor extends string | null = string | null> = BaseContext<Actor> & {
  db: TrackedDb;
  idempotencyKey: string;
  /** Stores a domain event in the same transaction. The name must be listed in `events`. */
  emit: (event: string, payload: unknown) => void;
  // dstack:feature workflows
  /** Starts a workflow if, and only if, this action commits. The same workflow key never starts twice. */
  startWorkflow: <Input>(workflow: WorkflowRef<Input>, input: Input) => Effect.Effect<void>;
  // dstack:end workflows
};

type Codec = Schema.ConstraintCodec<unknown, unknown>;

type Common<I extends Codec, O extends Codec> = {
  name: string;
  description: string;
  input: I;
  output: O;
  events?: string[];
  /** Top-level input and output fields replaced with "[redacted]" in the audit log and the stored replay response. */
  redact?: string[];
  /** Reads are not audited unless this is true. Writes are always audited. */
  auditRead?: boolean;
};

type Describe<I extends Codec, O extends Codec> = Common<I, O> &
  ({ auth: "public" } | { auth: "session"; permission: string });

export type HandlerError = ActionFailure | EffectDrizzleQueryError;

type Run<C, I extends Codec, O extends Codec> = (ctx: C, input: I["Type"]) => Effect.Effect<O["Type"], HandlerError>;

/**
 * Usually a generator function, which `defineAction` wraps in `Effect.fn(name)`. A handler that
 * yields nothing may instead return an Effect, which runs in a span with the same name.
 */
export type Handler<C, I extends Codec, O extends Codec> =
  | ((ctx: C, input: I["Type"]) => Generator<Effect.Effect<unknown, HandlerError>, O["Type"], unknown>)
  | Run<C, I, O>;

/** `auth` picks the context: a session handler sees `actorId` as a string. */
type ByAuth<I extends Codec, O extends Codec, Public, Session> = Common<I, O> &
  (
    | { auth: "public"; handler: Handler<Public, I, O> }
    | { auth: "session"; permission: string; handler: Handler<Session, I, O> }
  );

export type ReadSpec<I extends Codec, O extends Codec> = { kind: "read" } & ByAuth<
  I,
  O,
  ReadContext,
  ReadContext<string>
>;

export type WriteSpec<I extends Codec, O extends Codec> = { kind: "write" } & ByAuth<
  I,
  O,
  WriteContext,
  WriteContext<string>
>;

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

function preparer<C, I extends Codec, O extends Codec>(spec: Describe<I, O>, handler: Run<C, I, O>): Prepare<C> {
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

type Caller<Actor> = Omit<BaseContext<Actor>, "requestId">;

function signedIn<C extends Caller<string | null>>(ctx: C): ctx is C & Caller<string> {
  // dstack:multi-tenant
  if (ctx.orgId === null) return false;
  // dstack:end multi-tenant
  return ctx.actorId !== null;
}

const GeneratorFunction: unknown = Object.getPrototypeOf(function* () {});

function isGenerator<C, I extends Codec, O extends Codec>(
  handler: Handler<C, I, O>,
): handler is Exclude<Handler<C, I, O>, Run<C, I, O>> {
  return Object.getPrototypeOf(handler) === GeneratorFunction;
}

function wrap<C, I extends Codec, O extends Codec>(name: string, handler: Handler<C, I, O>): Run<C, I, O> {
  if (isGenerator(handler)) return Effect.fn(name)(handler);
  return (ctx, input) => handler(ctx, input).pipe(Effect.withSpan(name));
}

/** A session handler, given only contexts with an actor. The runner has refused the others already. */
function withActor<C extends Caller<string | null>, I extends Codec, O extends Codec>(
  name: string,
  handler: Handler<C & Caller<string>, I, O>,
): Run<C, I, O> {
  const run = wrap(name, handler);
  return (ctx, input) =>
    signedIn(ctx) ? run(ctx, input) : Effect.die(new Error(`${name} is a session action and ran without an actor`));
}

export function defineAction<I extends Codec, O extends Codec>(spec: ReadSpec<I, O>): ReadAction;
export function defineAction<I extends Codec, O extends Codec>(spec: WriteSpec<I, O>): WriteAction;
export function defineAction<I extends Codec, O extends Codec>(spec: ReadSpec<I, O> | WriteSpec<I, O>): ActionDef {
  if (spec.kind === "read") {
    const run =
      spec.auth === "session"
        ? withActor<ReadContext, I, O>(spec.name, spec.handler)
        : wrap<ReadContext, I, O>(spec.name, spec.handler);
    return { ...describe(spec), kind: spec.kind, prepare: preparer(spec, run) };
  }
  const run =
    spec.auth === "session"
      ? withActor<WriteContext, I, O>(spec.name, spec.handler)
      : wrap<WriteContext, I, O>(spec.name, spec.handler);
  return { ...describe(spec), kind: spec.kind, prepare: preparer(spec, run) };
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
  /**
   * Who is acting, for permissions and the idempotency key space: a user id, or for callers the
   * server itself created, a name such as `workflow:invoice-payout`. In a session action this is
   * `ctx.actorId`.
   */
  actorId: string | null;
  // dstack:multi-tenant
  /** The organisation the call acts in. Session actions need one. Checked by the surface, not the runner. */
  orgId: string | null;
  // dstack:end multi-tenant
  requestId: string;
  idempotencyKey: string | null;
  /**
   * Permissions for callers the server itself created, such as workflows and webhooks.
   * When present they replace the permission table. Never fill this from client input.
   */
  grants?: readonly string[];
  /** How the call arrived. */
  via: Via;
  /** Which webhook delivery, workflow run or schedule. */
  viaRef?: string | null;
  /**
   * The accountable user, logged as `action_log.actor_id`. Defaults to `actorId` for calls over
   * HTTP and MCP, and to nobody otherwise. A workflow step passes the user who started the run.
   */
  onBehalfOf?: string | null;
  /** What sent the call, such as `web /invoices` or `claude-code`. For debugging only. */
  client?: string | null;
  ip?: string | null;
  traceId?: string | null;
};
