import { Context, Effect } from "effect";
import type { Reach } from "./rules.js";
import type { Reader, TrackedDb } from "./tracked-db.js";
// dstack:feature workflows
import type { WorkflowEngine } from "effect/workflow";
// dstack:end workflows

// What the runner gives a handler for the length of one call. A handler, or a service it calls, asks
// for one by yielding it: `const db = yield* Db`. Asking for one that kind of action does not have,
// such as `Db` in a read, does not compile.
//
// They differ from call to call, so a service's methods ask for them too, and `@effect-leakable-service`
// tells Effect's checker that this is meant.

/**
 * The database, inside this call's transaction. Every write through it is kept in the change log.
 * Only in write actions.
 * @effect-leakable-service
 */
export class Db extends Context.Service<Db, TrackedDb>()("dstack/Db") {}

/**
 * The database for reading. In every action, so code that only reads works in both kinds.
 * @effect-leakable-service
 */
export class ReadDb extends Context.Service<ReadDb, Reader>()("dstack/ReadDb") {}

/**
 * The signed-in caller. Only in session actions, which the runner refuses to run without one.
 * @effect-leakable-service
 */
export class CurrentActor extends Context.Service<
  CurrentActor,
  {
    readonly id: string;
    // dstack:multi-tenant
    /** The organisation the call acts in. `Db` and `ReadDb` are limited to it. */
    readonly orgId: string;
    // dstack:end multi-tenant
  }
>()("dstack/CurrentActor") {}

/**
 * The record whose secret link the caller came with. Only in actions with `access: rules.byLink(…)`.
 * @effect-leakable-service
 */
export class CurrentLink extends Context.Service<CurrentLink, { readonly id: string }>()("dstack/CurrentLink") {}

/**
 * The call itself, in every action. `actorId` is null when an anonymous caller runs a public action.
 * @effect-leakable-service
 */
export class CurrentRequest extends Context.Service<
  CurrentRequest,
  {
    readonly id: string;
    readonly actorId: string | null;
    // dstack:multi-tenant
    readonly orgId: string | null;
    // dstack:end multi-tenant
    /** Null in reads. */
    readonly idempotencyKey: string | null;
  }
>()("dstack/CurrentRequest") {}

/**
 * What `emit` and `startWorkflow` need. Only in write actions.
 * @effect-leakable-service
 */
export class Effects extends Context.Service<
  Effects,
  {
    readonly emit: (event: string, payload: unknown) => Effect.Effect<void>;
    // dstack:feature workflows
    readonly startWorkflow: <Input>(workflow: WorkflowRef<Input>, input: Input) => Effect.Effect<void>;
    // dstack:end workflows
  }
>()("dstack/Effects") {}

/**
 * Stores a domain event in the same transaction. The action must list the name in `events`.
 * @public Apps call this from their actions.
 */
export const emit = (event: string, payload: unknown): Effect.Effect<void, never, Effects> =>
  Effect.flatMap(Effects, (effects) => effects.emit(event, payload));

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

/**
 * Starts a workflow if, and only if, this action commits. The same workflow key never starts twice.
 * @public Apps call this from their actions.
 */
export const startWorkflow = <Input>(workflow: WorkflowRef<Input>, input: Input): Effect.Effect<void, never, Effects> =>
  Effect.flatMap(Effects, (effects) => effects.startWorkflow(workflow, input));
// dstack:end workflows

/**
 * What access rules know about this call. For `select` and `recordHistory`, not for handlers.
 * @effect-leakable-service
 */
export class Sight extends Context.Service<Sight, { readonly raw: Reader; readonly reach: Reach }>()("dstack/Sight") {}

/** Everything the runner may provide. */
export type CallServices = Db | ReadDb | CurrentActor | CurrentLink | CurrentRequest | Effects | Sight;
