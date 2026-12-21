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
export type WorkflowRef<I> = { name: string; readonly __input?: (input: I) => void };

export type WorkflowDef = {
  name: string;
  permissions: string[];
  schedule: { cron: string; input: unknown } | null;
  run: (ctx: WorkflowContext, rawInput: unknown) => Promise<unknown>;
};

export function defineWorkflow<I extends z.ZodType>(spec: {
  name: string;
  input: I;
  /** Permissions granted to the actions this workflow runs. */
  permissions?: string[];
  /** UTC cron schedule. */
  schedule?: { cron: string; input: z.input<I> };
  handler: (ctx: WorkflowContext, input: z.output<I>) => Promise<unknown>;
}): WorkflowDef & WorkflowRef<z.input<I>> {
  return {
    name: spec.name,
    permissions: spec.permissions ?? [],
    schedule: spec.schedule ?? null,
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
