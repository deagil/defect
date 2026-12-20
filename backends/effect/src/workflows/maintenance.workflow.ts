import { Cron, DateTime, Effect, Layer, Schema } from "effect";
import { ClusterCron } from "effect/cluster";
import { Activity, Workflow } from "effect/workflow";
import { pruneIdempotencyKeys } from "../core/maintenance.js";

const Maintenance = Workflow.make("Maintenance", {
  payload: { day: Schema.String, keepKeysForDays: Schema.Finite },
  success: Schema.Finite,
  idempotencyKey: ({ day }) => day,
});

const MaintenanceWorkflow = Maintenance.toLayer(
  Effect.fn("Maintenance")(function* (payload) {
    return yield* Activity.make({
      name: "PruneIdempotencyKeys",
      success: Schema.Finite,
      execute: Effect.orDie(pruneIdempotencyKeys(payload.keepKeysForDays)),
    });
  }),
);

const MaintenanceSchedule = ClusterCron.make({
  name: "Maintenance",
  cron: Cron.parseUnsafe("0 3 * * *"),
  execute: Effect.gen(function* () {
    const day = DateTime.formatIsoDateUtc(yield* DateTime.now);
    yield* Maintenance.execute({ day, keepKeysForDays: 30 }, { discard: true });
  }),
});

export const MaintenanceLive = MaintenanceSchedule.pipe(Layer.provideMerge(MaintenanceWorkflow));
