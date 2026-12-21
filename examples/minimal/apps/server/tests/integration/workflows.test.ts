import { DBOS } from "@dbos-inc/dbos-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actions } from "../../src/actions/index.js";
import { savedHistories } from "../../src/core/replay.js";
import { startWorkflowRuntime, type WorkflowRuntime } from "../../src/core/workflow-runtime.js";
import { createDb, createPool } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { workflows } from "../../src/workflows/index.js";
import { temporaryDatabase } from "../support/database.js";

const savedShapes = savedHistories().map(({ history }) => ({
  workflow: history.workflow,
  steps: history.steps.map((step) => step.name),
}));

describe("scheduled workflows", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let runtime: WorkflowRuntime;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    runtime = await startWorkflowRuntime({ databaseUrl: database.url, db: createDb(pool), actions, workflows });
  }, 60_000);
  afterAll(async () => {
    await runtime.stop();
    await pool.end();
    await database.drop();
  });

  const scheduled = workflows.filter((workflow) => workflow.schedule).map((workflow) => [workflow.name]);

  // An app may have no scheduled workflows, and vitest fails a file with no tests.
  it.runIf(scheduled.length === 0)("starts the engine with no scheduled workflows", () => {
    expect(scheduled).toEqual([]);
  });

  it.each(scheduled)("%s runs, and its current steps are saved as a history", async (name) => {
    const handle = await DBOS.triggerSchedule(name);
    await handle.getResult();
    const steps = (await DBOS.listWorkflowSteps(handle.workflowID)) ?? [];
    expect(savedShapes).toContainEqual({ workflow: name, steps: steps.map((step) => step.name) });
  });
});
