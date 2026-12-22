import { Context, Cron, Data, DateTime, Effect, Layer, Schedule, Schema } from "effect";
import { ClusterCron, type Sharding } from "effect/cluster";
import { Activity, Workflow, WorkflowEngine } from "effect/workflow";
import { eq } from "drizzle-orm";
import { AppDb } from "../db/client.js";
// dstack:multi-tenant
import { organisation } from "../db/platform-schema.js";
// dstack:end multi-tenant
import { workflowRuns } from "../db/platform-schema.js";
import { type ActionDef, type ActionRegistry } from "./action.js";
import type { WorkflowRef } from "./context.js";
import { reportError } from "./errors.js";
import type { PortFault } from "./ports.js";
import { runAction } from "./runner.js";

/**
 * The app's actions, for workflow steps. A service, so that workflows need not import actions.
 * `appActions` makes it, with the services those actions use.
 */
export class AppActions extends Context.Service<AppActions, ActionRegistry<never>>()("dstack/AppActions") {}

/** The same actions, needing nothing more from whoever runs them. */
function provideServices<R>(actions: ActionRegistry<R>, services: Context.Context<R>): ActionRegistry<never> {
  const provided = ({ prepare, ...action }: ActionDef<R>): ActionDef<never> => ({
    ...action,
    prepare: (raw) =>
      Effect.map(prepare(raw), ({ input, run }) => ({
        input,
        run: (call) => Effect.provideContext(run(call), services),
      })),
  });
  return Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, provided(action)]));
}

/** Makes `AppActions` from the app's actions. The services they use must be provided to it. */
export const appActions = <R>(actions: ActionRegistry<R>): Layer.Layer<AppActions, never, R> =>
  Layer.effect(
    AppActions,
    Effect.map(Effect.context<R>(), (services) => provideServices(actions, services)),
  );

/** The permissions the running workflow grants to the actions it runs. */
class WorkflowGrants extends Context.Service<WorkflowGrants, { permissions: readonly string[] }>()(
  "dstack/WorkflowGrants",
) {}

/** How often each step name has been used in this pass over the workflow's body, and by which fiber. */
class StepNames extends Context.Service<StepNames, Map<string, { uses: number; fiber: number }>>()(
  "dstack/StepNames",
) {}

/**
 * The engine tells steps apart by name, and answers a name it has seen from storage. So the second
 * use of a name in one run becomes `name#2`, or it would be skipped and given the first one's output.
 *
 * The count is only the same on a replay if the steps run in the same order. Steps in parallel may
 * not, and would then get each other's outputs, so there a name can be used only once.
 */
const uniqueName = Effect.fnUntraced(function* (name: string) {
  const names = yield* StepNames;
  const fiber = yield* Effect.withFiber((current) => Effect.succeed(current.id));
  const before = names.get(name);
  if (before && before.fiber !== fiber) {
    const message =
      `two steps that may run in parallel are both called "${name}", so a replay could swap their results. ` +
      "Give each a name of its own, such as `charge:${invoiceId}`.";
    return yield* Effect.die(new Error(message));
  }
  const uses = (before?.uses ?? 0) + 1;
  names.set(name, { uses, fiber });
  return uses === 1 ? name : `${name}#${uses}`;
});

/** What every workflow body gets. It may use services of the app too, which the server must provide. */
type WorkflowServices =
  | AppActions
  | AppDb
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance
  | WorkflowGrants
  | StepNames;

type PlainStruct = Workflow.AnyStructSchema & { EncodingServices: never; DecodingServices: never };

type Schedule_<P> = {
  /** UTC cron expression. */
  cron: string;
  /** The input for each run, given the time it was due. */
  input: (scheduledAt: Date) => P;
};

type Common<I extends PlainStruct, Y> = {
  /** The stable name. Saved histories and runs in progress refer to it. */
  name: string;
  input: I;
  /** Permissions granted to the actions this workflow runs. */
  permissions?: string[];
  /**
   * The body. Wrapped in `Effect.fn(name)`, so write the generator directly. Nothing may be left to
   * fail: deal with each step's failures, or say with `Effect.orDie` that one should end the run.
   */
  handler: (input: I["Type"]) => Generator<Y, void, never>;
};

/** A workflow started by actions needs a key. One that only runs on a schedule may leave it out. */
type Keyed<I extends PlainStruct> =
  | {
      /** The run's identity, from the business record. The same key never starts twice. */
      key: (input: I["Type"]) => string;
      schedule?: Schedule_<I["Type"]>;
    }
  | { key?: undefined; schedule: Schedule_<I["Type"]> };

/** A workflow. `R` is the app's own services that its body uses. */
export type WorkflowDef<I extends PlainStruct = PlainStruct, R = unknown> = WorkflowRef<I["Type"]> & {
  // The type Workflow.make gives, which wraps plain fields; `I` is always a schema here.
  workflow: Workflow.Workflow<
    string,
    I extends Schema.Struct.Fields ? Schema.Struct<I> : I,
    typeof Schema.Void,
    typeof Schema.Never
  >;
  /** Registers the body with the engine. */
  layer: Layer.Layer<never, never, AppActions | AppDb | WorkflowEngine.WorkflowEngine | R>;
  /** Starts runs on the cron schedule, if there is one. */
  schedule: Layer.Layer<never, never, WorkflowEngine.WorkflowEngine | Sharding.Sharding> | null;
};

/** Without a key, the input itself is the run's identity. */
const inputKey = (input: unknown) => JSON.stringify(input);

export function defineWorkflow<I extends PlainStruct, Y extends Effect.Effect<unknown, never, unknown> = never>(
  spec: Common<I, Y> & Keyed<I>,
): WorkflowDef<I, Exclude<Effect.Services<Y>, WorkflowServices>> {
  const workflow = Workflow.make(spec.name, { payload: spec.input, idempotencyKey: spec.key ?? inputKey });
  type Used = Effect.Services<Y>;
  // The same generator. `Y` cannot fail, and says which services it uses.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const handler = spec.handler as (input: I["Type"]) => Effect.fn.Return<void, never, Used>;
  const body = Effect.fn(spec.name)(handler);
  const grants = { permissions: spec.permissions ?? [] };
  const layer = workflow.toLayer((input) =>
    body(input).pipe(
      Effect.provideService(WorkflowGrants, grants),
      // New for each pass, so that a replay counts the same way as the first time.
      Effect.provideServiceEffect(
        StepNames,
        Effect.sync(() => new Map<string, { uses: number; fiber: number }>()),
      ),
    ),
  );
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
    // Everything a body gets for itself was provided above, which leaves these.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    layer: layer as WorkflowDef<I, Exclude<Used, WorkflowServices>>["layer"],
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

type Registered<R> = Pick<WorkflowDef<never, R>, "layer" | "schedule">;
type WorkflowServicesOf<W> = W extends Registered<infer R> ? R : never;

/** The bodies of every workflow, and their schedules. */
export function workflowLayers<const L extends readonly Registered<unknown>[]>(list: L) {
  const bodies = Layer.mergeAll(Layer.empty, ...list.map((workflow) => workflow.layer));
  return {
    // `L` knows which services each body needs. `map` forgets them.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    WorkflowsLive: bodies as Registered<WorkflowServicesOf<L[number]>>["layer"],
    SchedulesLive: Layer.mergeAll(
      Layer.empty,
      ...list.flatMap((workflow) => (workflow.schedule ? [workflow.schedule] : [])),
    ),
  };
}

/** An action said no, for a reason such as `conflict`. Asking again would give the same answer. */
export class ActionRefused extends Schema.TaggedError<ActionRefused, { readonly brand: unique symbol }>()(
  "ActionRefused",
  {
    action: Schema.String,
    code: Schema.String,
    message: Schema.String,
  },
) {}

/**
 * A step kept going wrong until its retries ran out. The work may or may not have happened: a vendor
 * that never answered can still have taken the payment.
 */
export class StepGaveUp extends Schema.TaggedError<StepGaveUp, { readonly brand: unique symbol }>()("StepGaveUp", {
  step: Schema.String,
  message: Schema.String,
}) {}

/** Something went wrong inside a step that trying again may put right. */
export class StepFault extends Data.TaggedError("StepFault")<{ message: string }> {}

type Fault = StepFault | PortFault;
const FAULTS = new Set<unknown>(["StepFault", "PortFailure", "DeadlineExceeded"] satisfies Fault["_tag"][]);

function isFault(error: unknown): error is Fault {
  return typeof error === "object" && error !== null && "_tag" in error && FAULTS.has(error._tag);
}

/** About 1, 2, 4 and 8 seconds, each up to a fifth off, so runs that failed together do not all return at once. */
const retries = { schedule: Schedule.exponential("1 second").pipe(Schedule.jittered), times: 4 };

/** Retries faults, then gives up. Any other failure is an answer, and passes straight through. */
const settle = <A, E, R>(name: string, execute: Effect.Effect<A, E | Fault, R>) =>
  execute.pipe(
    Effect.retry({ ...retries, while: isFault }),
    Effect.catchIf(isFault, (fault) => Effect.fail(new StepGaveUp({ step: name, message: fault.message }))),
  );

/**
 * One durable step. How it ended is stored, whether output or failure, so a finished step never runs
 * twice, but a crash can repeat one that was in progress.
 *
 * Faults, such as a vendor outage, are retried and then become `StepGaveUp`. List the failures the
 * workflow should act on, such as a declined card, in `failure`: they are never retried. `execute`
 * may fail in no other way. Turn anything else into one of these, or into a `StepFault`.
 */
export function step<S extends Schema.Constraint, R, F extends Schema.Constraint = typeof Schema.Never>(options: {
  name: string;
  success: S;
  failure?: F;
  execute: Effect.Effect<S["Type"], NoInfer<F["Type"]> | Fault, R>;
}) {
  // Without `failure`, F is Never, so this is an F either way.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const failure = (options.failure ?? Schema.Never) as F;
  return Effect.gen(function* () {
    const name = yield* uniqueName(options.name);
    const reported = options.execute.pipe(
      Effect.tapError((error) =>
        isFault(error)
          ? Effect.gen(function* () {
              const { executionId } = yield* WorkflowEngine.WorkflowInstance;
              yield* Effect.promise(() =>
                reportError({
                  source: "workflow_step",
                  sourceRef: `${executionId}:${name}`,
                  requestId: executionId,
                  error,
                }),
              );
            })
          : Effect.void,
      ),
    );
    return yield* Activity.make({
      name,
      success: options.success,
      error: Schema.Union([failure, StepGaveUp]),
      execute: settle(name, reported),
    });
  });
}

type ActionStepOptions = {
  name: string;
  /** The step's own name, if it is not `action:<name>`. Needed when one action runs several times in parallel. */
  step?: string;
  input: unknown;
  // dstack:multi-tenant
  /** For a scheduled run, which acts for no organisation until it names one. */
  orgId?: string;
  // dstack:end multi-tenant
};

function makeActionStep<S extends Schema.Constraint>(
  options: ActionStepOptions,
  name: string,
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
      .pipe(Effect.mapError((error) => new StepFault({ message: error.message })));
    const result = yield* runAction(actions, options.name, options.input, {
      actorId: `workflow:${workflow._tag}`,
      requestId: executionId,
      // By the step's own name, so that a second call of one action is not taken for a repeat of the first.
      idempotencyKey: `${executionId}:${name}`,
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
    const { code, message } = result.error;
    return yield* code === "internal"
      ? new StepFault({ message: `${options.name}: ${message}` })
      : new ActionRefused({ action: options.name, code, message });
  });
  return Activity.make({
    name,
    success,
    error: Schema.Union([ActionRefused, StepGaveUp]),
    execute: settle(name, attempt).pipe(
      Effect.flatMap((value) => Effect.orDie(Schema.decodeUnknownEffect(success)(value))),
    ),
  });
}

type ActionStep<S extends Schema.Constraint> = Effect.Effect<
  S["Type"],
  ActionRefused | StepGaveUp,
  Effect.Services<ReturnType<typeof makeActionStep<S>>> | WorkflowGrants | StepNames
>;

/**
 * Runs an action as a step, with an idempotency key derived from the workflow run and the
 * workflow's permissions, and returns what the action returned. Pass `success` to type the
 * result and check it when it is replayed. Fails with `ActionRefused` if the action says no, and
 * with `StepGaveUp` if it kept going wrong.
 * @public Apps call this from their workflows.
 */
export function actionStep(options: ActionStepOptions): ActionStep<typeof Schema.Unknown>;
export function actionStep<S extends Schema.Constraint>(options: ActionStepOptions & { success: S }): ActionStep<S>;
export function actionStep(options: ActionStepOptions & { success?: Schema.Constraint }): unknown {
  return Effect.gen(function* () {
    const grants = yield* WorkflowGrants;
    // dstack:multi-tenant
    const name = yield* uniqueName(options.step ?? `action:${options.name}${options.orgId ? `:${options.orgId}` : ""}`);
    // dstack:end multi-tenant
    // dstack:single-tenant
    // const name = yield* uniqueName(options.step ?? `action:${options.name}`);
    // dstack:end single-tenant
    return yield* makeActionStep(options, name, options.success ?? Schema.Unknown, grants);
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
  }).pipe(Effect.mapError((error) => new StepFault({ message: error.message }))),
}).pipe(Effect.orDie);
// dstack:end multi-tenant
