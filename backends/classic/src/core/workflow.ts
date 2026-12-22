import type { PoolClient } from "pg";
import type { z } from "zod";

export type StepOptions = { maxAttempts?: number };

export type WorkflowContext = {
  workflowId: string;
  /** Runs once and stores the output. May run again after a crash, so make it idempotent. */
  step: <T>(name: string, run: () => Promise<T>, options?: StepOptions) => Promise<T>;
  /** Runs an action as a step, with an idempotency key derived from this workflow. */
  // dstack:multi-tenant
  runAction: (name: string, input: unknown, options?: { orgId?: string }) => Promise<unknown>;
  /** Every organisation's id, read once per run. For scheduled workflows, which act for none until they name one. */
  orgIds: () => Promise<string[]>;
  // dstack:end multi-tenant
  // dstack:single-tenant
  // runAction: (name: string, input: unknown) => Promise<unknown>;
  // dstack:end single-tenant
  /** True for runs that reach this point on the new code, false for runs already past it. */
  patch: (name: string) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
};

/** What an action needs in order to start a workflow. */
export type WorkflowRef<I> = { name: string; key: (input: I) => string };

export type WorkflowDef = {
  name: string;
  permissions: string[];
  schedule: { cron: string; input: (scheduledAt: Date) => unknown } | null;
  run: (ctx: WorkflowContext, rawInput: unknown) => Promise<unknown>;
};

type Schedule<I> = {
  /** UTC cron expression. */
  cron: string;
  /** The input for each run, given the time it was due. */
  input: (scheduledAt: Date) => I;
};

type Common<I extends z.ZodType> = {
  /** The stable name. Saved histories and runs in progress refer to it. */
  name: string;
  input: I;
  /** Permissions granted to the actions this workflow runs. */
  permissions?: string[];
  handler: (ctx: WorkflowContext, input: z.output<I>) => Promise<unknown>;
};

/** A workflow started by actions needs a key. One that only runs on a schedule may leave it out. */
type Keyed<I extends z.ZodType> =
  | {
      /** The run's identity, from the business record. The same key never starts twice. */
      key: (input: z.input<I>) => string;
      schedule?: Schedule<z.input<I>>;
    }
  | { key?: undefined; schedule: Schedule<z.input<I>> };

/** Without a key, the input itself is the run's identity. */
const inputKey = (input: unknown) => JSON.stringify(input);

export function defineWorkflow<I extends z.ZodType>(spec: Common<I> & Keyed<I>): WorkflowDef & WorkflowRef<z.input<I>> {
  const schedule = spec.schedule;
  return {
    name: spec.name,
    key: spec.key ?? inputKey,
    permissions: spec.permissions ?? [],
    schedule: schedule ?? null,
    run: (ctx, rawInput) => spec.handler(ctx, spec.input.parse(rawInput)),
  };
}

export type WorkflowRequest = { name: string; id: string; input: unknown };
export type WorkflowEnqueuer = (client: PoolClient, request: WorkflowRequest) => Promise<void>;

let enqueuer: WorkflowEnqueuer | undefined;

/** Set by the workflow runtime at startup. Tests may set their own. */
export function bindWorkflowEnqueuer(next: WorkflowEnqueuer | undefined): void {
  enqueuer = next;
}

export async function enqueueWorkflow(client: PoolClient, request: WorkflowRequest): Promise<void> {
  if (!enqueuer) throw new Error(`cannot start ${request.name}: the workflow runtime is not running`);
  await enqueuer(client, request);
}
