import { Context, Cron, Data, DateTime, Effect, Layer, Schedule, Schema } from "effect";
import { ClusterCron, type Sharding } from "effect/cluster";
import { Activity, Workflow, WorkflowEngine } from "effect/workflow";
import { eq } from "drizzle-orm";
import { AppDb } from "../db/client.js";
// dstack:multi-tenant
import { organisation } from "../db/platform-schema.js";
// dstack:end multi-tenant
import { workflowRuns } from "../db/platform-schema.js";
import type { ActionRegistry, WorkflowRef } from "./action.js";
import { reportError } from "./errors.js";
import { runAction } from "./runner.js";

/** The app's actions, for workflow steps. A service, so that workflows need not import actions. */
export class AppActions extends Context.Service<AppActions, ActionRegistry>()("dstack/AppActions") {}

/** The permissions the running workflow grants to the actions it runs. */
class WorkflowGrants extends Context.Service<WorkflowGrants, { permissions: readonly string[] }>()(
  "dstack/WorkflowGrants",
) {}

/** What a workflow body may use. */
export type WorkflowServices =
  | AppActions
  | AppDb
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance
  | WorkflowGrants;

type PlainStruct = Workflow.AnyStructSchema & { EncodingServices: never; DecodingServices: never };

type Schedule_<P> = {
  /** UTC cron expression. */
  cron: string;
  /** The input for each run, given the time it was due. */
  input: (scheduledAt: Date) => P;
};

type Common<I extends PlainStruct> = {
  /** The stable name. Saved histories and runs in progress refer to it. */
  name: string;
  input: I;
  /** Permissions granted to the actions this workflow runs. */
  permissions?: string[];
  /** The body. Wrapped in `Effect.fn(name)`, so write the generator directly. */
  handler: (input: I["Type"]) => Generator<Effect.Effect<unknown, never, WorkflowServices>, void, unknown>;
};

/** A workflow started by actions needs a key. One that only runs on a schedule may leave it out. */
type Keyed<I extends PlainStruct> =
  | {
      /** The run's identity, from the business record. The same key never starts twice. */
      key: (input: I["Type"]) => string;
      schedule?: Schedule_<I["Type"]>;
    }
  | { key?: undefined; schedule: Schedule_<I["Type"]> };

export type WorkflowDef<I extends PlainStruct = PlainStruct> = WorkflowRef<I["Type"]> & {
  // The type Workflow.make gives, which wraps plain fields; `I` is always a schema here.
  workflow: Workflow.Workflow<
    string,
    I extends Schema.Struct.Fields ? Schema.Struct<I> : I,
    typeof Schema.Void,
    typeof Schema.Never
  >;
  /** Registers the body with the engine. */
  layer: Layer.Layer<never, never, Exclude<WorkflowServices, WorkflowEngine.WorkflowInstance | WorkflowGrants>>;
  /** Starts runs on the cron schedule, if there is one. */
  schedule: Layer.Layer<never, never, WorkflowEngine.WorkflowEngine | Sharding.Sharding> | null;
};

/** Without a key, the input itself is the run's identity. */
const inputKey = (input: unknown) => JSON.stringify(input);

export function defineWorkflow<I extends PlainStruct>(spec: Common<I> & Keyed<I>): WorkflowDef<I> {
  const workflow = Workflow.make(spec.name, { payload: spec.input, idempotencyKey: spec.key ?? inputKey });
  const body = Effect.fn(spec.name)(spec.handler);
  const grants = { permissions: spec.permissions ?? [] };
  const layer = workflow.toLayer((input) => body(input).pipe(Effect.provideService(WorkflowGrants, grants)));
  const { schedule } = spec;
  return {
    name: spec.name,
    // dstack:single-tenant
    // start: Effect.fnUntraced(function* (input) {
    // dstack:end single-tenant
    // dstack:multi-tenant
    start: Effect.fnUntraced(function* (input, orgId) {
      // dstack:end multi-tenant
      const engine = yield* WorkflowEngine.WorkflowEngine;
      // dstack:multi-tenant
      // With the organisation, so that two with the same key each get their own run.
      const executionId = `${orgId ?? ""}:${yield* workflow.executionId(input)}`;
      // dstack:end multi-tenant
      // dstack:single-tenant
      // const executionId = yield* workflow.executionId(input);
      // dstack:end single-tenant
      yield* engine
        .execute(workflow, { executionId, payload: input, discard: true, detached: true })
        .pipe(Effect.orDie);
      return executionId;
    }),
    workflow,
    layer,
    schedule: schedule
      ? ClusterCron.make({
          name: spec.name,
          cron: Cron.parseUnsafe(schedule.cron),
          execute: Effect.gen(function* () {
            const due = yield* ClusterCron.CurrentScheduledTime;
            yield* workflow.execute(schedule.input(DateTime.toDateUtc(due)), { discard: true });
          }),
        })
      : null,
  };
}

/** The bodies of every workflow, and their schedules. */
export function workflowLayers(list: readonly Pick<WorkflowDef<never>, "layer" | "schedule">[]) {
  return {
    WorkflowsLive: Layer.mergeAll(Layer.empty, ...list.map((workflow) => workflow.layer)),
    SchedulesLive: Layer.mergeAll(
      Layer.empty,
      ...list.flatMap((workflow) => (workflow.schedule ? [workflow.schedule] : [])),
    ),
  };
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
      Effect.tapError((error) =>
        Effect.gen(function* () {
          const { executionId } = yield* WorkflowEngine.WorkflowInstance;
          yield* Effect.promise(() =>
            reportError({
              source: "workflow_step",
              sourceRef: `${executionId}:${options.name}`,
              requestId: executionId,
              error,
            }),
          );
        }),
      ),
      Effect.retry(retries),
      Effect.orDie,
    ),
  });
}

type ActionStepOptions = {
  name: string;
  input: unknown;
  // dstack:multi-tenant
  /** For a scheduled run, which acts for no organisation until it names one. */
  orgId?: string;
  // dstack:end multi-tenant
};

function makeActionStep<S extends Schema.Constraint>(
  options: ActionStepOptions,
  success: S,
  grants: WorkflowGrants["Service"],
) {
  const attempt = Effect.gen(function* () {
    const actions = yield* AppActions;
    const { executionId, workflow } = yield* WorkflowEngine.WorkflowInstance;
    // A run an action started acts for that action's user. Other runs were started by a schedule.
    const db = yield* AppDb;
    const [started] = yield* db
      .select({
        actorId: workflowRuns.actorId,
        // dstack:multi-tenant
        orgId: workflowRuns.orgId,
        // dstack:end multi-tenant
      })
      .from(workflowRuns)
      .where(eq(workflowRuns.runId, executionId))
      .pipe(Effect.mapError((error) => new StepFailed({ message: error.message })));
    const result = yield* runAction(actions, options.name, options.input, {
      actorId: `workflow:${workflow._tag}`,
      requestId: executionId,
      idempotencyKey: `${executionId}:${options.name}`,
      grants: grants.permissions,
      via: started ? "workflow" : "schedule",
      viaRef: executionId,
      onBehalfOf: started?.actorId ?? null,
      // dstack:multi-tenant
      // A run started in an organisation stays in it.
      orgId: started ? started.orgId : (options.orgId ?? null),
      // dstack:end multi-tenant
    });
    if (result.ok) return result.value;
    const message = `${options.name} failed: ${result.error.code}: ${result.error.message}`;
    // A refusal would give the same answer again, so only unexpected failures are retried.
    return yield* result.error.code === "internal" ? new StepFailed({ message }) : new ActionRefused({ message });
  });
  return Activity.make({
    // dstack:multi-tenant
    name: options.orgId ? `action:${options.name}:${options.orgId}` : `action:${options.name}`,
    // dstack:end multi-tenant
    // dstack:single-tenant
    // name: `action:${options.name}`,
    // dstack:end single-tenant
    success,
    execute: attempt.pipe(
      Effect.flatMap((value) => Schema.decodeUnknownEffect(success)(value)),
      Effect.retry({ ...retries, while: (error) => error._tag === "StepFailed" }),
      Effect.orDie,
    ),
  });
}

type ActionStep<S extends Schema.Constraint> = Effect.Effect<
  Effect.Success<ReturnType<typeof makeActionStep<S>>>,
  never,
  Effect.Services<ReturnType<typeof makeActionStep<S>>> | WorkflowGrants
>;

/**
 * Runs an action as a step, with an idempotency key derived from the workflow run and the
 * workflow's permissions, and returns what the action returned. Pass `success` to type the
 * result and check it when it is replayed.
 * @public Apps call this from their workflows.
 */
export function actionStep(options: ActionStepOptions): ActionStep<typeof Schema.Unknown>;
export function actionStep<S extends Schema.Constraint>(options: ActionStepOptions & { success: S }): ActionStep<S>;
export function actionStep(options: ActionStepOptions & { success?: Schema.Constraint }): unknown {
  return Effect.gen(function* () {
    const grants = yield* WorkflowGrants;
    return yield* makeActionStep(options, options.success ?? Schema.Unknown, grants);
  });
}
// dstack:multi-tenant

/**
 * Every organisation's id, read once per run, for scheduled workflows: `for (const orgId of yield* orgIds)`.
 * @public Apps call this from their workflows.
 */
export const orgIds = step({
  name: "org-ids",
  success: Schema.Array(Schema.String),
  execute: Effect.gen(function* () {
    const db = yield* AppDb;
    const rows = yield* db.select({ id: organisation.id }).from(organisation).orderBy(organisation.id);
    return rows.map((row) => row.id);
  }),
});
// dstack:end multi-tenant
