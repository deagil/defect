// Runs one workflow in its own process, so the test can kill it. See workflow-recovery.test.ts.
import { Console, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Activity, Workflow } from "effect/workflow";
import { workflowEngineLayer } from "../../src/core/workflow-engine.js";
import { databaseLayer } from "../../src/db/client.js";

const [url = "", mode] = process.argv.slice(2);

const TwoSteps = Workflow.make("TwoSteps", {
  payload: { id: Schema.String },
  success: Schema.String,
  idempotencyKey: ({ id }) => id,
});

const record = (step: string) =>
  Activity.make({
    name: step,
    success: Schema.String,
    execute: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO step_runs (step) VALUES (${step})`;
      return step;
    }).pipe(Effect.orDie),
  });

const TwoStepsLive = TwoSteps.toLayer(
  Effect.fn("TwoSteps")(function* () {
    yield* record("first");
    if (mode === "crash") {
      yield* Console.log("ready to crash");
      return yield* Effect.never;
    }
    return yield* record("second");
  }),
);

const program = TwoSteps.execute({ id: "run-1" }).pipe(
  Effect.tap((result) => Console.log(`finished ${result}`)),
  Effect.provide(
    TwoStepsLive.pipe(
      Layer.provideMerge(workflowEngineLayer({ secret: "recovery-worker-secret-for-tests-only" })),
      Layer.provideMerge(databaseLayer(url)),
    ),
  ),
);
await Effect.runPromise(program);
process.exit(0);
