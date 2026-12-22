import { describe, expect, it } from "vitest";
import { z } from "zod";
import { replayHistory, savedHistories } from "../../src/core/replay.js";
import { defineWorkflow } from "../../src/core/workflow.js";
import { workflows } from "../../src/workflows/index.js";

const histories = savedHistories();

type Handler = Parameters<typeof defineWorkflow>[0]["handler"];
const workflowOf = (handler: Handler) => defineWorkflow({ name: "w", input: z.object({}), key: () => "w", handler });

describe("workflow histories", () => {
  // A new app has no workflows yet, and vitest fails a suite with no tests.
  it.runIf(workflows.length === 0)("has no workflows yet", () => {
    expect(histories).toEqual([]);
  });

  it.each(workflows.map((workflow) => [workflow.name]))("%s has a saved history", (name) => {
    expect(histories.some(({ history }) => history.workflow === name)).toBe(true);
  });

  it.each(histories.map(({ file, history }) => [file, history] as const))(
    "%s still replays on the current code",
    async (_file, history) => {
      const current = workflows.find((candidate) => candidate.name === history.workflow);
      // Delete a workflow's histories only once no run of it is in progress.
      if (!current) throw new Error(`${history.workflow} has a history but no code`);
      await expect(replayHistory(current, history)).resolves.toBeUndefined();
    },
  );
});

describe("replay", () => {
  const history = {
    workflow: "w",
    input: {},
    steps: [
      { name: "a", output: 1 },
      { name: "b", output: 2 },
    ],
  };

  it("accepts a step added at the end", async () => {
    const next = workflowOf(async (ctx) => {
      for (const name of ["a", "b", "c"]) await ctx.step(name, async () => 0);
    });
    await expect(replayHistory(next, history)).resolves.toBeUndefined();
  });

  it("rejects a step inserted before a completed one", async () => {
    const next = workflowOf(async (ctx) => {
      for (const name of ["a", "new", "b"]) await ctx.step(name, async () => 0);
    });
    await expect(replayHistory(next, history)).rejects.toThrow(/ctx\.patch/);
  });

  it("rejects a removed step", async () => {
    const next = workflowOf(async (ctx) => {
      await ctx.step("a", async () => 0);
    });
    await expect(replayHistory(next, history)).rejects.toThrow(/no longer runs "b"/);
  });

  it("rejects a patch call whose branches do not keep the old path", async () => {
    const next = workflowOf(async (ctx) => {
      await ctx.patch("cosmetic");
      for (const name of ["a", "new", "b"]) await ctx.step(name, async () => 0);
    });
    await expect(replayHistory(next, history)).rejects.toThrow(/ctx\.patch/);
  });

  it("accepts an inserted step behind a patch", async () => {
    const next = workflowOf(async (ctx) => {
      await ctx.step("a", async () => 0);
      if (await ctx.patch("add-new")) await ctx.step("new", async () => 0);
      await ctx.step("b", async () => 0);
    });
    await expect(replayHistory(next, history)).resolves.toBeUndefined();
  });
});
