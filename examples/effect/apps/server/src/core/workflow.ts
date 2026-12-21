import { Context, Data, Effect, Schedule, Schema } from "effect";
import { Activity, WorkflowEngine } from "effect/workflow";
import type { ActionRegistry } from "./action.js";
import { runAction } from "./runner.js";

/** The app's actions, for workflow steps. A service, so that workflows need not import actions. */
export class AppActions extends Context.Service<AppActions, ActionRegistry>()("dstack/AppActions") {}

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

type ActionStepOptions = { name: string; input: unknown; permissions: string[] };

function makeActionStep<S extends Schema.Constraint>(options: ActionStepOptions, success: S) {
  const attempt = Effect.gen(function* () {
    const actions = yield* AppActions;
    const { executionId, workflow } = yield* WorkflowEngine.WorkflowInstance;
    const result = yield* runAction(actions, options.name, options.input, {
      actorId: `workflow:${workflow._tag}`,
      requestId: executionId,
      idempotencyKey: `${executionId}:${options.name}`,
      grants: options.permissions,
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
 * Runs an action as a step, with an idempotency key derived from the workflow run, and returns
 * what the action returned. Pass `success` to type the result and check it when it is replayed.
 * @public Apps call this from their workflows.
 */
export function actionStep(options: ActionStepOptions): ReturnType<typeof makeActionStep<typeof Schema.Unknown>>;
export function actionStep<S extends Schema.Constraint>(
  options: ActionStepOptions & { success: S },
): ReturnType<typeof makeActionStep<S>>;
export function actionStep(options: ActionStepOptions & { success?: Schema.Constraint }): unknown {
  return makeActionStep(options, options.success ?? Schema.Unknown);
}
