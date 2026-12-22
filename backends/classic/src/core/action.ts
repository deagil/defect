import type { z } from "zod";
import { toJson } from "./json.js";
import type { Via } from "../db/platform-schema.js";
import { err, ok, type Result } from "./result.js";
import type { ReadDb, TrackedDb } from "./tracked-db.js";
// dstack:feature workflows
import type { WorkflowRef } from "./workflow.js";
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
  startWorkflow: <I>(workflow: WorkflowRef<I>, input: I) => void;
  // dstack:end workflows
};

/**
 * The standard error for a record that does not exist: `notFound("Invoice", id)`.
 * @public Apps call this from their actions.
 */
export function notFound<T = never>(what: string, id: string): Result<T> {
  return err("not_found", `${what} ${id} was not found`);
}

/**
 * The standard error for a record whose state does not allow the change.
 * @public Apps call this from their actions.
 */
export function conflict<T = never>(message: string): Result<T> {
  return err("conflict", message);
}

type Common<I extends z.ZodType, O extends z.ZodType> = {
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

type Describe<I extends z.ZodType, O extends z.ZodType> = Common<I, O> &
  ({ auth: "public" } | { auth: "session"; permission: string });

export type Handler<C, I extends z.ZodType, O extends z.ZodType> = (
  ctx: C,
  input: z.output<I>,
) => Promise<Result<z.input<O>>>;

/** `auth` picks the context: a session handler sees `actorId` as a string. */
type ByAuth<I extends z.ZodType, O extends z.ZodType, Public, Session> = Common<I, O> &
  (
    | { auth: "public"; handler: Handler<Public, I, O> }
    | { auth: "session"; permission: string; handler: Handler<Session, I, O> }
  );

export type ReadSpec<I extends z.ZodType, O extends z.ZodType> = { kind: "read" } & ByAuth<
  I,
  O,
  ReadContext,
  ReadContext<string>
>;

export type WriteSpec<I extends z.ZodType, O extends z.ZodType> = { kind: "write" } & ByAuth<
  I,
  O,
  WriteContext,
  WriteContext<string>
>;

/** Valid input, bound to the handler that accepts it. */
export type Prepared<C> = { ok: true; input: unknown; run: (ctx: C) => Promise<Result<unknown>> };
type Invalid = { ok: false; message: string };

type Described = {
  name: string;
  auth: "public" | "session";
  /** Permission the actor must hold. Null only for public actions. */
  permission: string | null;
  description: string;
  input: z.ZodType;
  output: z.ZodType;
  events: string[];
  redact: string[];
  auditRead: boolean;
};

export type ReadAction = Described & { kind: "read"; prepare: (raw: unknown) => Prepared<ReadContext> | Invalid };
export type WriteAction = Described & { kind: "write"; prepare: (raw: unknown) => Prepared<WriteContext> | Invalid };
export type ActionDef = ReadAction | WriteAction;

function describe<I extends z.ZodType, O extends z.ZodType>(spec: Describe<I, O>): Described {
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

function preparer<C, I extends z.ZodType, O extends z.ZodType>(spec: Describe<I, O>, handler: Handler<C, I, O>) {
  return (raw: unknown): Prepared<C> | Invalid => {
    const parsed = spec.input.safeParse(raw);
    if (!parsed.success) return { ok: false, message: parsed.error.message };
    return {
      ok: true,
      input: parsed.data,
      run: async (ctx) => {
        const result = await handler(ctx, parsed.data);
        if (!result.ok) return result;
        // Parsing also drops fields that the contract does not mention.
        const output = spec.output.safeParse(result.value);
        if (!output.success) throw new Error(`${spec.name} returned invalid output: ${output.error.message}`);
        return ok(toJson(output.data));
      },
    };
  };
}

type Caller<Actor> = Omit<BaseContext<Actor>, "requestId">;

function signedIn<C extends Caller<string | null>>(ctx: C): ctx is C & Caller<string> {
  // dstack:multi-tenant
  if (ctx.orgId === null) return false;
  // dstack:end multi-tenant
  return ctx.actorId !== null;
}

/** A session handler, given only contexts with an actor. The runner has refused the others already. */
function withActor<C extends Caller<string | null>, I extends z.ZodType, O extends z.ZodType>(
  name: string,
  handler: Handler<C & Caller<string>, I, O>,
): Handler<C, I, O> {
  return async (ctx, input) => {
    if (!signedIn(ctx)) throw new Error(`${name} is a session action and ran without an actor`);
    return handler(ctx, input);
  };
}

export function defineAction<I extends z.ZodType, O extends z.ZodType>(spec: ReadSpec<I, O>): ReadAction;
export function defineAction<I extends z.ZodType, O extends z.ZodType>(spec: WriteSpec<I, O>): WriteAction;
export function defineAction<I extends z.ZodType, O extends z.ZodType>(
  spec: ReadSpec<I, O> | WriteSpec<I, O>,
): ActionDef {
  if (spec.kind === "read") {
    const handler = spec.auth === "session" ? withActor<ReadContext, I, O>(spec.name, spec.handler) : spec.handler;
    return { ...describe(spec), kind: spec.kind, prepare: preparer(spec, handler) };
  }
  const handler = spec.auth === "session" ? withActor<WriteContext, I, O>(spec.name, spec.handler) : spec.handler;
  return { ...describe(spec), kind: spec.kind, prepare: preparer(spec, handler) };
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
