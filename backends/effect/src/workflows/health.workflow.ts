import { Effect, Schema } from "effect";
import { Activity, Workflow } from "effect/workflow";

export const HealthWorkflow = Workflow.make("HealthWorkflow", {
  payload: { ping: Schema.String },
  success: Schema.String,
  idempotencyKey: ({ ping }) => ping,
});

export const HealthWorkflowLayer = HealthWorkflow.toLayer(
  Effect.fn("HealthWorkflow")(function* (payload) {
    return yield* Activity.make({
      name: "ReadHealth",
      success: Schema.String,
      execute: Effect.succeed(payload.ping),
    });
  }),
);
