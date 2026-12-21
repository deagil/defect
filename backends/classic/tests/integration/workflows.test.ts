import { DBOS } from "@dbos-inc/dbos-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actions } from "../../src/actions/index.js";
import { savedHistories } from "../../src/core/replay.js";
import { startWorkflowRuntime, type WorkflowRuntime } from "../../src/core/workflow-runtime.js";
import { createDb, createPool } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { installErrorLog } from "../../src/core/errors.js";
import { defineWorkflow } from "../../src/core/workflow.js";
import { workflows } from "../../src/workflows/index.js";
import { z } from "zod";
// dstack:multi-tenant
import { addOrg } from "../support/access.js";
// dstack:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const savedShapes = savedHistories().map(({ history }) => ({
  workflow: history.workflow,
  steps: history.steps.map((step) => step.name),
}));

let flakyAttempts = 0;
// Runs only when triggered here: its schedule is once a year.
const flaky = defineWorkflow({
  name: "test-flaky",
  input: z.object({}),
  schedule: { cron: "0 0 1 1 *", input: () => ({}) },
  handler: async (ctx) => {
    await ctx.step("call-vendor", async () => {
      flakyAttempts += 1;
      if (flakyAttempts === 1) throw new Error("first try fails");
      return flakyAttempts;
    });
  },
});

// dstack:multi-tenant
let withoutOrg: unknown;
const everyOrg = defineWorkflow({
  name: "test-every-org",
  input: z.object({}),
  permissions: ["roles.read"],
  schedule: { cron: "0 0 1 1 *", input: () => ({}) },
  handler: async (ctx) => {
    for (const orgId of await ctx.orgIds()) await ctx.runAction("roles.list", {}, { orgId });
    withoutOrg = await ctx.runAction("roles.list", {}).catch((error: unknown) => String(error));
  },
});
// dstack:end multi-tenant

describe("scheduled workflows", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let runtime: WorkflowRuntime;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    installErrorLog(pool);
    runtime = await startWorkflowRuntime({
      databaseUrl: database.url,
      db: createDb(pool),
      actions,
      // dstack:multi-tenant
      workflows: [...workflows, flaky, everyOrg],
      // dstack:end multi-tenant
      // dstack:single-tenant
      // workflows: [...workflows, flaky],
      // dstack:end single-tenant
    });
  }, 60_000);
  afterAll(async () => {
    installErrorLog(undefined);
    await runtime.stop();
    await pool.end();
    await database.drop();
  });

  it("records a step that failed, then succeeds on the retry", async () => {
    const handle = await DBOS.triggerSchedule("test-flaky");
    await handle.getResult();
    const { rows } = await pool.query("SELECT source, source_ref, request_id, message FROM dstack.error_log");
    expect(rows).toEqual([
      {
        source: "workflow_step",
        source_ref: `${handle.workflowID}:call-vendor`,
        request_id: handle.workflowID,
        message: "first try fails",
      },
    ]);
  });

  // dstack:multi-tenant
  it("acts for each organisation in turn, and for none without being told", async () => {
    await addOrg(pool, "a");
    await addOrg(pool, "b");
    const handle = await DBOS.triggerSchedule("test-every-org");
    await handle.getResult();
    expect(withoutOrg).toMatch(/roles.list failed: forbidden/);
    const steps = (await DBOS.listWorkflowSteps(handle.workflowID)) ?? [];
    expect(steps[0]?.output).toEqual(["a", "b"]);
  });
  // dstack:end multi-tenant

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
