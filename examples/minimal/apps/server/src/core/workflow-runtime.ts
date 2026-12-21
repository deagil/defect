import { DBOS, DBOSClient } from "@dbos-inc/dbos-sdk";
import { eq, lt } from "drizzle-orm";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import type { Database } from "../db/client.js";
import { idempotencyKeys, workflowRuns } from "../db/platform-schema.js";
import type { ActionRegistry } from "./action.js";
import { applyRetention } from "./logs.js";
import { runAction } from "./runner.js";
import { bindWorkflowEnqueuer, type WorkflowContext, type WorkflowDef } from "./workflow.js";

const QUEUE = "workflows";

/** An action refused the request. Trying again would give the same answer. */
class ActionRefused extends Error {}

const step: WorkflowContext["step"] = (name, run, options) =>
  DBOS.runStep(run, {
    name,
    retriesAllowed: true,
    maxAttempts: options?.maxAttempts ?? 5,
    intervalSeconds: 1,
    shouldRetry: (error) => !(error instanceof ActionRefused),
  });

function contextFor(workflow: WorkflowDef, db: Database, actions: ActionRegistry): WorkflowContext {
  const workflowId = DBOS.workflowID;
  if (!workflowId) throw new Error(`${workflow.name} must run inside DBOS`);

  return {
    workflowId,
    step,
    runAction: (name, input) =>
      step(`action:${name}`, async () => {
        // A run an action started acts for that action's user. Other runs were started by a schedule.
        const [started] = await db
          .select({ actorId: workflowRuns.actorId })
          .from(workflowRuns)
          .where(eq(workflowRuns.runId, workflowId));
        const result = await runAction(db, actions, name, input, {
          actorId: `workflow:${workflow.name}`,
          requestId: workflowId,
          idempotencyKey: `${workflowId}:${DBOS.stepID}`,
          grants: workflow.permissions,
          via: started ? "workflow" : "schedule",
          viaRef: workflowId,
          onBehalfOf: started?.actorId ?? null,
        });
        if (result.ok) return result.value;
        const message = `${name} failed: ${result.error.code}: ${result.error.message}`;
        throw result.error.code === "internal" ? new Error(message) : new ActionRefused(message);
      }),
    patch: (name) => DBOS.patch(name),
    sleep: (ms) => DBOS.sleep(ms),
    platform: {
      pruneIdempotencyKeys: async (olderThanDays) => {
        const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
        const removed = await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, cutoff));
        return removed.rowCount ?? 0;
      },
      applyRetention: (retention) => applyRetention(db, retention),
    },
  };
}

export type WorkflowRuntime = { stop: () => Promise<void> };

export async function startWorkflowRuntime(options: {
  databaseUrl: string;
  db: Database;
  actions: ActionRegistry;
  workflows: WorkflowDef[];
}): Promise<WorkflowRuntime> {
  const { databaseUrl, db, actions, workflows } = options;
  DBOS.setConfig({
    name: APP_NAME,
    systemDatabaseUrl: databaseUrl,
    applicationVersion: APPLICATION_VERSION,
    logLevel: process.env.DBOS_LOG_LEVEL ?? "warn",
  });

  const schedules = [];
  for (const workflow of workflows) {
    const run = (input: unknown) => workflow.run(contextFor(workflow, db, actions), input);
    DBOS.registerWorkflow(run, { name: workflow.name });
    if (workflow.schedule) {
      const { cron, input } = workflow.schedule;
      const workflowFn = DBOS.registerWorkflow(
        async (scheduledAt: Date, _context: unknown): Promise<void> => {
          await run(input(scheduledAt));
        },
        { name: `${workflow.name}:scheduled` },
      );
      schedules.push({ scheduleName: workflow.name, workflowFn, schedule: cron });
    }
  }

  await DBOS.launch();
  await DBOS.registerQueue(QUEUE);
  if (schedules.length > 0) await DBOS.applySchedules(schedules);
  const client = await DBOSClient.create({
    systemDatabaseUrl: databaseUrl,
    systemDatabasePool: db.$client,
    applicationName: APP_NAME,
  });
  bindWorkflowEnqueuer(async (transaction, request) => {
    await client.enqueueInTransaction(
      transaction,
      { queueName: QUEUE, workflowName: request.name, workflowID: request.id },
      request.input,
    );
  });

  return {
    stop: async () => {
      bindWorkflowEnqueuer(undefined);
      await DBOS.shutdown({ workflowCompletionTimeoutMS: 5000 });
      await client.destroy();
    },
  };
}
