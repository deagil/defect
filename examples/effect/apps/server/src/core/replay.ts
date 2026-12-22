import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Cause, Data, Effect, Exit, Layer, Schema } from "effect";
import { Workflow, WorkflowEngine } from "effect/workflow";
import { AppDb } from "../db/client.js";
import type { Integration } from "./ports.js";
import { AppActions } from "./workflow.js";

/** A finished run. Saved in workflows/histories/ and replayed in CI. */
const WorkflowHistory = Schema.Struct({
  workflow: Schema.String,
  payload: Schema.Record(Schema.String, Schema.Unknown),
  steps: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      output: Schema.optionalKey(Schema.Unknown),
      /** For a step that failed, in place of its output, such as `{ "_tag": "CardDeclined", … }`. */
      failure: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});
export type WorkflowHistory = typeof WorkflowHistory.Type;

const directory = join(import.meta.dirname, "../workflows/histories");
const decodeHistory = Schema.decodeUnknownSync(WorkflowHistory);

export function savedHistories(): { file: string; history: WorkflowHistory }[] {
  return readdirSync(directory)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, history: decodeHistory(JSON.parse(readFileSync(join(directory, file), "utf8"))) }));
}

export class ReplayMismatch extends Data.TaggedError("ReplayMismatch")<{ message: string }> {}
class EndOfHistory extends Data.TaggedError("EndOfHistory")<{}> {}

const RULE = "Leave this workflow as it was, and make the change in a new workflow with a new name.";

type Execute = Parameters<WorkflowEngine.Encoded["register"]>[1];

/** What a workflow may need. Its steps are not executed, so it can call any integration. */
type Replayable = Layer.Layer<never, never, WorkflowEngine.WorkflowEngine | AppDb | AppActions | Integration<string>>;

/** An engine that answers each step from the saved run instead of doing the work. */
function replayEngine(history: WorkflowHistory, length: number) {
  const recorded = history.steps.slice(0, length);
  const handlers = new Map<string, { workflow: Workflow.Any; execute: Execute }>();
  let position = 0;

  const unsupported = Effect.die(
    new ReplayMismatch({ message: `${history.workflow}: replay supports steps and short sleeps only` }),
  );
  const engine = WorkflowEngine.makeUnsafe({
    register: (workflow, execute) => Effect.sync(() => void handlers.set(workflow._tag, { workflow, execute })),
    activityExecute: (activity) =>
      Effect.suspend(() => {
        const next = recorded[position];
        if (!next) return Effect.die(new EndOfHistory());
        if (next.name !== activity.name) {
          const message =
            `${history.workflow}: a run that stopped after ${length} steps would break. Step ${position + 1} was ` +
            `"${next.name}" but the code now asks for "${activity.name}". ${RULE}`;
          return Effect.die(new ReplayMismatch({ message }));
        }
        position += 1;
        const exit = "failure" in next ? Exit.fail(next.failure) : Exit.succeed(next.output);
        return Effect.succeed(new Workflow.Complete({ exit }));
      }),
    execute: () => unsupported,
    poll: () => Effect.succeedNone,
    interrupt: () => Effect.void,
    interruptUnsafe: () => Effect.void,
    resume: () => Effect.void,
    deferredResult: () => unsupported,
    deferredDone: () => unsupported,
    scheduleClock: () => unsupported,
  });
  return { engine, handlers, recorded, position: () => position };
}

const replayPrefix = Effect.fnUntraced(function* (workflows: Replayable, history: WorkflowHistory, length: number) {
  const { engine, handlers, recorded, position } = replayEngine(history, length);
  // Steps are never executed, so nothing reads this.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unsafe-class-instance-assignment
  const noDatabase = Layer.succeed(AppDb, {} as AppDb["Service"]);
  // Nor do steps look up an integration until they execute, so this names them without making any.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const noIntegrations = Layer.empty as Layer.Layer<Integration<string>>;
  const unused = Layer.mergeAll(noDatabase, noIntegrations, Layer.succeed(AppActions, {}));
  yield* Layer.build(
    workflows.pipe(Layer.provide(Layer.succeed(WorkflowEngine.WorkflowEngine, engine)), Layer.provide(unused)),
  );
  const handler = handlers.get(history.workflow);
  if (!handler) {
    const message = `${history.workflow} has a saved run but no code. Keep it until no run of it is in progress.`;
    return yield* new ReplayMismatch({ message });
  }

  const instance = WorkflowEngine.WorkflowInstance.initial(handler.workflow, "replay");
  const exit = yield* Effect.exit(
    handler.execute(history.payload, "replay").pipe(
      Effect.provideService(WorkflowEngine.WorkflowInstance, instance),
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.catchDefect((defect) => (defect instanceof EndOfHistory ? Effect.void : Effect.die(defect))),
    ),
  );
  if (Exit.isFailure(exit)) {
    const mismatch = exit.cause.reasons.find(
      (reason) => reason._tag === "Die" && reason.defect instanceof ReplayMismatch,
    );
    const message =
      mismatch?._tag === "Die"
        ? String(mismatch.defect)
        : `${history.workflow}: replay failed. ${RULE}\n${Cause.pretty(exit.cause)}`;
    return yield* new ReplayMismatch({ message });
  }
  const skipped = recorded[position()];
  if (skipped) {
    const message = `${history.workflow}: the code no longer runs "${skipped.name}", which a run in progress has completed. ${RULE}`;
    return yield* new ReplayMismatch({ message });
  }
  return undefined;
}, Effect.scoped);

/** Replays a saved run from every point at which a deploy could have interrupted it. */
export const replayHistory = Effect.fn("replayHistory")(function* (workflows: Replayable, history: WorkflowHistory) {
  for (let length = 0; length <= history.steps.length; length += 1) yield* replayPrefix(workflows, history, length);
});
