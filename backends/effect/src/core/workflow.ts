import { Context, Cron, Data, DateTime, Effect, Layer, Schedule, Schema } from "effect";
import { ClusterCron, type Sharding } from "effect/cluster";
import { Activity, Workflow, WorkflowEngine } from "effect/workflow";
import type { AppDb } from "../db/client.js";
import type { ActionRegistry } from "./action.js";
import { runAction } from "./runner.js";

/** The app's actions, for workflow steps. A service, so that workflows need not import actions. */
export class AppActions extends Context.Service<AppActions, ActionRegistry>()("dstack/AppActions") {}

/** Permissions granted to the actions a workflow runs. `defineWorkflow` stores them on the workflow. */
const WorkflowPermissions = Context.Reference<readonly string[]>("dstack/WorkflowPermissions", {
  defaultValue: () => [],
});

/** Services a workflow body may use. */
type WorkflowServices = AppDb | AppActions | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance;

/** An input schema that needs no services to encode or decode, so the engine can store it. */
type PlainInput = Workflow.AnyStructSchema & { EncodingServices: never; DecodingServices: never };

export type WorkflowDef = {
  name: string;
  /** Registers the workflow with the engine. */
  layer: Layer.Layer<never, never, Exclude<WorkflowServices, WorkflowEngine.WorkflowInstance>>;
  /** Starts runs on the workflow's schedule, if it has one. */
  schedule: Layer.Layer<never, never, Sharding.Sharding | WorkflowEngine.WorkflowEngine> | null;
};

/**
 * A durable workflow. The same shape as on the classic backend: a stable name, the input, a key
 * that identifies the run, the permissions its action steps get, an optional schedule, and the body.
 */
export function defineWorkflow<I extends PlainInput>(spec: {
  /** The stable name. Runs in progress find their code by it, so never rename a workflow. */
  name: string;
  input: I;
  /** The run's identity, built from the business record. The same key never starts twice. */
  key: (input: I["Type"]) => string;
  /** Permissions granted to the actions this workflow runs. */
  permissions?: string[];
  /** UTC cron schedule. One run starts each time it is due, however many servers are running. */
  schedule?: { cron: string; input: I["Type"] };
  handler: (input: I["Type"]) => Generator<Effect.Effect<unknown, never, WorkflowServices>, void, unknown>;
}) {
  const workflow = Workflow.make(spec.name, {
    payload: spec.input,
    idempotencyKey: spec.key,
    annotations: Context.make(WorkflowPermissions, spec.permissions ?? []),
  });
  const body = Effect.fn(spec.name)(spec.handler);
  const start = (engine: WorkflowEngine.WorkflowEngine["Service"], input: I["Type"], suffix = "") =>
    Effect.flatMap(workflow.executionId(input), (executionId) =>
      engine.execute(workflow, { executionId: executionId + suffix, payload: input, discard: true, detached: true }),
    ).pipe(Effect.orDie);

  let schedule: WorkflowDef["schedule"] = null;
  if (spec.schedule) {
    const { cron, input } = spec.schedule;
    schedule = ClusterCron.make({
      name: spec.name,
      cron: Cron.parseUnsafe(cron),
      execute: Effect.gen(function* () {
        const due = yield* ClusterCron.CurrentScheduledTime;
        const engine = yield* WorkflowEngine.WorkflowEngine;
        // The key alone would match every earlier run, so the time it was due is part of the id.
        yield* start(engine, input, `@${DateTime.formatIso(due)}`);
      }),
    });
  }

  return {
    name: spec.name,
    /** The underlying Effect workflow, for tests and for polling a run. */
    workflow,
    layer: workflow.toLayer((input) => body(input)),
    schedule,
    start: (engine: WorkflowEngine.WorkflowEngine["Service"], input: I["Type"]) => start(engine, input),
  };
}

/** Registers every workflow with the engine. */
export function workflowsLayer(workflows: readonly WorkflowDef[]) {
  return Layer.mergeAll(Layer.empty, ...workflows.map((workflow) => workflow.layer));
}

/** Starts every workflow schedule. */
export function schedulesLayer(workflows: readonly WorkflowDef[]) {
  return Layer.mergeAll(
    Layer.empty,
    ...workflows.flatMap((workflow) => (workflow.schedule ? [workflow.schedule] : [])),
  );
}

class ActionRefused extends Data.TaggedError("ActionRefused")<{ message: string }> {}
class StepFailed extends Data.TaggedError("StepFailed")<{ message: string }> {}

const retries = { schedule: Schedule.exponential("1 second"), times: 4 };

/**
 * One durable step. Its output is stored, so a finished step never runs twice, but a crash can
 * repeat one that was in progress. Failures are retried, then end the workflow.
 */
export function step<S extends Schema.Constraint, E, R>(options: {
  name: string;
  success: S;
  execute: Effect.Effect<S["Type"], E, R>;
}) {
  return Activity.make({
    name: options.name,
    success: options.success,
    execute: options.execute.pipe(
      Effect.tapError((error) => Effect.logWarning(`step ${options.name} failed`, error)),
      Effect.retry(retries),
      Effect.orDie,
    ),
  });
}

type ActionStepOptions = { name: string; input: unknown };

function makeActionStep<S extends Schema.Constraint>(options: ActionStepOptions, success: S) {
  const attempt = Effect.gen(function* () {
    const actions = yield* AppActions;
    const { executionId, workflow } = yield* WorkflowEngine.WorkflowInstance;
    const result = yield* runAction(actions, options.name, options.input, {
      actorId: `workflow:${workflow._tag}`,
      requestId: executionId,
      idempotencyKey: `${executionId}:${options.name}`,
      grants: Context.get(workflow.annotations, WorkflowPermissions),
    });
    if (result.ok) return result.value;
    const message = `${options.name} failed: ${result.error.code}: ${result.error.message}`;
    // A refusal would give the same answer again, so only unexpected failures are retried.
    return yield* result.error.code === "internal" ? new StepFailed({ message }) : new ActionRefused({ message });
  });
  return Activity.make({
    name: `action:${options.name}`,
    success,
    execute: attempt.pipe(
      Effect.flatMap((value) => Schema.decodeUnknownEffect(success)(value)),
      Effect.retry({ ...retries, while: (error) => error._tag === "StepFailed" }),
      Effect.orDie,
    ),
  });
}

/**
 * Runs an action as a step, with an idempotency key derived from the workflow run and the
 * workflow's permissions, and returns what the action returned. Pass `success` to type the result and check it when it is replayed.
 * @public Apps call this from their workflows.
 */
export function actionStep(options: ActionStepOptions): ReturnType<typeof makeActionStep<typeof Schema.Unknown>>;
export function actionStep<S extends Schema.Constraint>(
  options: ActionStepOptions & { success: S },
): ReturnType<typeof makeActionStep<S>>;
export function actionStep(options: ActionStepOptions & { success?: Schema.Constraint }): unknown {
  return makeActionStep(options, options.success ?? Schema.Unknown);
}
