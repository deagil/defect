import { Effect, Schema } from "effect";
// dstack:multi-tenant
import { orgIds } from "../core/workflow.js";
// dstack:end multi-tenant
import { actionStep, defineWorkflow, step } from "../core/workflow.js";
import { Storage } from "../integrations/storage.js";

const Leftover = Schema.Struct({ fileId: Schema.String, key: Schema.String });

const Forgotten = Schema.Struct({ fileId: Schema.String });
const forget = (fileId: string) => ({ name: "files.forget", input: { fileId }, success: Forgotten });

/** Deletes a file from storage, then its row. If storage does not answer, tonight's cleanup tries again. */
const removeFile = (key: string, thenForget: Parameters<typeof actionStep>[0]) =>
  step({ name: "remove", success: Schema.Void, execute: Storage.remove({ key }) }).pipe(
    Effect.andThen(actionStep(thenForget)),
    // Each failed try is in the error log.
    Effect.catchTag("StepGaveUp", () => Effect.void),
    Effect.orDie,
  );

/** Runs when someone deletes a file. */
export const fileRemoval = defineWorkflow({
  name: "file-removal",
  input: Leftover,
  key: ({ fileId }) => fileId,
  permissions: ["files.clean-up"],
  handler: function* ({ fileId, key }) {
    yield* removeFile(key, forget(fileId));
  },
});

/** Every night, removes uploads that nobody finished, and deleted files that storage did not remove then. */
export const fileCleanup = defineWorkflow({
  name: "file-cleanup",
  input: Schema.Struct({ due: Schema.String }),
  permissions: ["files.clean-up"],
  schedule: { cron: "40 3 * * *", input: (scheduledAt) => ({ due: scheduledAt.toISOString() }) },
  handler: function* () {
    const success = Schema.Struct({ files: Schema.Array(Leftover) });
    // dstack:multi-tenant
    for (const orgId of yield* orgIds) {
      const leftovers = actionStep({ name: "files.leftovers", input: {}, success, orgId });
      const { files } = yield* leftovers.pipe(Effect.orDie);
      for (const { fileId, key } of files) yield* removeFile(key, { ...forget(fileId), orgId });
    }
    // dstack:end multi-tenant
    // dstack:single-tenant
    // const { files } = yield* actionStep({ name: "files.leftovers", input: {}, success }).pipe(Effect.orDie);
    // for (const { fileId, key } of files) yield* removeFile(key, forget(fileId));
    // dstack:end single-tenant
  },
});
