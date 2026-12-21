import type { z } from "zod";
import { toJson } from "./json.js";
import { ok, type Result } from "./result.js";
import type { ReadDb, TrackedDb } from "./tracked-db.js";
import type { WorkflowRef } from "./workflow.js";

type BaseContext = { actorId: string | null; requestId: string };

export type ReadContext = BaseContext & { db: ReadDb };

export type WriteContext = BaseContext & {
  db: TrackedDb;
  idempotencyKey: string;
  /** Stores a domain event in the same transaction. The name must be listed in `events`. */
  emit: (event: string, payload: unknown) => void;
  /** Starts a workflow if, and only if, this action commits. The same id never starts twice. */
  startWorkflow: <I>(workflow: WorkflowRef<I>, id: string, input: I) => void;
};

type Describe<I extends z.ZodType, O extends z.ZodType> = {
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

type Handler<C, I extends z.ZodType, O extends z.ZodType> = (ctx: C, input: z.output<I>) => Promise<Result<z.input<O>>>;

export type ReadSpec<I extends z.ZodType, O extends z.ZodType> = Describe<I, O> & {
  kind: "read";
  handler: Handler<ReadContext, I, O>;
};

export type WriteSpec<I extends z.ZodType, O extends z.ZodType> = Describe<I, O> & {
  kind: "write";
  handler: Handler<WriteContext, I, O>;
};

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

export function defineAction<I extends z.ZodType, O extends z.ZodType>(spec: ReadSpec<I, O>): ReadAction;
export function defineAction<I extends z.ZodType, O extends z.ZodType>(spec: WriteSpec<I, O>): WriteAction;
export function defineAction<I extends z.ZodType, O extends z.ZodType>(
  spec: ReadSpec<I, O> | WriteSpec<I, O>,
): ActionDef {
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
