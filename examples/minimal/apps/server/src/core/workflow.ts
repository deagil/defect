import type { PoolClient } from "pg";
import type { z } from "zod";

export type StepOptions = { maxAttempts?: number };

export type WorkflowContext = {
  workflowId: string;
  /** Runs once and stores the output. May run again after a crash, so make it idempotent. */
  step: <T>(name: string, run: () => Promise<T>, options?: StepOptions) => Promise<T>;
  /** Runs an action as a step, with an idempotency key derived from this workflow. */
  runAction: (name: string, input: unknown) => Promise<unknown>;
  /** True for runs that reach this point on the new code, false for runs already past it. */
  patch: (name: string) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  platform: { pruneIdempotencyKeys: (olderThanDays: number) => Promise<number> };
};

/** What an action needs in order to start a workflow. */
export type WorkflowRef<I> = {
  name: string;
  /** The run id for this input: the workflow name and its key. Throws if the input is invalid. */
  runId: (input: I) => string;
};

export type WorkflowDef = {
  name: string;
  permissions: string[];
  schedule: { cron: string; input: unknown } | null;
  run: (ctx: WorkflowContext, rawInput: unknown) => Promise<unknown>;
};

export function defineWorkflow<I extends z.ZodType>(spec: {
  /** The stable name. Runs in progress find their code by it, so never rename a workflow. */
  name: string;
  input: I;
  /** The run's identity, built from the business record. The same key never starts twice. */
  key: (input: z.output<I>) => string;
  /** Permissions granted to the actions this workflow runs. */
  permissions?: string[];
  /** UTC cron schedule. One run starts each time it is due, however many servers are running. */
  schedule?: { cron: string; input: z.input<I> };
  handler: (ctx: WorkflowContext, input: z.output<I>) => Promise<void>;
}): WorkflowDef & WorkflowRef<z.input<I>> {
  return {
    name: spec.name,
    permissions: spec.permissions ?? [],
    schedule: spec.schedule ?? null,
    runId: (input) => `${spec.name}:${spec.key(spec.input.parse(input))}`,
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
