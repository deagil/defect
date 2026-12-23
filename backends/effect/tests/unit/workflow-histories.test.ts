import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";
// defect:feature email
import { Outbox } from "../../src/core/outbox.js";
// defect:end email
import { replayHistory, savedHistories } from "../../src/core/replay.js";
import { defineWorkflow, step } from "../../src/core/workflow.js";
import { ServicesLive } from "../../src/services/index.js";
import { workflows, WorkflowsLive } from "../../src/workflows/index.js";

const histories = savedHistories();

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
      const live = WorkflowsLive.pipe(
        // defect:feature email
        Layer.provide(Outbox.layer("a secret for tests", "http://localhost")),
        // defect:end email
        Layer.provide(ServicesLive),
      );
      await expect(Effect.runPromise(replayHistory(live, history))).resolves.toBeUndefined();
    },
  );
});

describe("replay", () => {
  const history = {
    workflow: "W",
    payload: { id: "1" },
    steps: [
      { name: "a", output: 1 },
      { name: "b", output: 2 },
    ],
  };
  const W = { name: "W", input: Schema.Struct({ id: Schema.String }), key: ({ id }: { id: string }) => id };
  const doing = (...names: string[]) =>
    defineWorkflow({
      ...W,
      handler: function* () {
        for (const name of names) {
          yield* step({ name, success: Schema.Finite, execute: Effect.succeed(0) }).pipe(Effect.orDie);
        }
      },
    }).layer;
  const replay = (...names: string[]) => Effect.runPromise(replayHistory(doing(...names), history));

  it("accepts the same steps", async () => {
    await expect(replay("a", "b")).resolves.toBeUndefined();
  });

  it("accepts a step added at the end", async () => {
    await expect(replay("a", "b", "c")).resolves.toBeUndefined();
  });

  it.each([
    ["inserted before a completed one", ["a", "new", "b"], /asks for "new"/],
    ["renamed", ["a", "b2"], /asks for "b2"/],
    ["reordered", ["b", "a"], /asks for "b"/],
    ["removed", ["a"], /no longer runs "b"/],
  ])("rejects a step %s", async (_case, names, message) => {
    await expect(replay(...names)).rejects.toThrow(message);
  });

  it("rejects an output the step can no longer read", async () => {
    const changed = defineWorkflow({
      ...W,
      handler: function* () {
        yield* step({ name: "a", success: Schema.String, execute: Effect.succeed("") }).pipe(Effect.orDie);
        yield* step({ name: "b", success: Schema.Finite, execute: Effect.succeed(0) }).pipe(Effect.orDie);
      },
    });
    await expect(Effect.runPromise(replayHistory(changed.layer, history))).rejects.toThrow(/replay failed/);
  });

  it("follows the path a failed step took", async () => {
    class Declined extends Schema.TaggedError<Declined, { readonly brand: unique symbol }>()("Declined", {
      reason: Schema.String,
    }) {}
    const seen: string[] = [];
    const paying = defineWorkflow({
      ...W,
      handler: function* () {
        yield* step({ name: "a", success: Schema.Finite, failure: Declined, execute: Effect.succeed(0) }).pipe(
          Effect.catchTags({
            Declined: ({ reason }) => Effect.sync(() => void seen.push(reason)),
            StepGaveUp: ({ message }) => Effect.sync(() => void seen.push(message)),
          }),
        );
      },
    });
    for (const failure of [
      { _tag: "Declined", reason: "no funds" },
      { _tag: "StepGaveUp", step: "a", message: "vendor is down" },
    ]) {
      await Effect.runPromise(replayHistory(paying.layer, { ...history, steps: [{ name: "a", failure }] }));
    }
    expect(seen).toEqual(["no funds", "vendor is down"]);
  });

  it("rejects a saved run whose workflow was deleted", async () => {
    await expect(Effect.runPromise(replayHistory(doing("a"), { ...history, workflow: "Gone" }))).rejects.toThrow(
      /no code/,
    );
  });
});
