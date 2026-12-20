import { Cron, DateTime, Effect, Schema } from "effect";
import { ClusterCron } from "effect/cluster";
import { Workflow } from "effect/workflow";
import { pruneIdempotencyKeys } from "../core/maintenance.js";
import { step } from "../core/workflow.js";

export const Maintenance = Workflow.make("Maintenance", {
  payload: { day: Schema.String, keepKeysForDays: Schema.Finite },
  success: Schema.Finite,
  idempotencyKey: ({ day }) => day,
});

export const MaintenanceLive = Maintenance.toLayer(
  Effect.fn("Maintenance")(function* (payload) {
    return yield* step({
      name: "prune-idempotency-keys",
      success: Schema.Finite,
      execute: pruneIdempotencyKeys(payload.keepKeysForDays),
    });
  }),
);

export const MaintenanceSchedule = ClusterCron.make({
  name: "Maintenance",
  cron: Cron.parseUnsafe("0 3 * * *"),
  execute: Effect.gen(function* () {
    const day = DateTime.formatIsoDateUtc(yield* DateTime.now);
    yield* Maintenance.execute({ day, keepKeysForDays: 30 }, { discard: true });
  }),
});
