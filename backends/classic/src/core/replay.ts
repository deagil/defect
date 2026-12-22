import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { WorkflowContext, WorkflowDef } from "./workflow.js";

const WorkflowHistory = z.object({
  workflow: z.string(),
  input: z.unknown(),
  steps: z.array(z.object({ name: z.string(), output: z.unknown() })),
});

/** A finished run, as DBOS recorded it. Saved in workflows/histories/ and replayed in CI. */
export type WorkflowHistory = z.output<typeof WorkflowHistory>;

const directory = join(import.meta.dirname, "../workflows/histories");

export function savedHistories(): { file: string; history: WorkflowHistory }[] {
  return readdirSync(directory)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({
      file,
      history: WorkflowHistory.parse(JSON.parse(readFileSync(join(directory, file), "utf8"))),
    }));
}

class ReachedEndOfHistory extends Error {}

async function replayPrefix(workflow: WorkflowDef, history: WorkflowHistory, length: number): Promise<void> {
  const recorded = history.steps.slice(0, length);
  let position = 0;

  const next = (name: string): unknown => {
    const step = recorded[position];
    if (!step) throw new ReachedEndOfHistory();
    if (step.name !== name) {
      throw new Error(
        `${workflow.name}: a run that stopped after ${length} steps would break. ` +
          `Step ${position + 1} was "${step.name}" but the code now asks for "${name}". ` +
          "Put the change behind ctx.patch() and keep the old path.",
      );
    }
    position += 1;
    return step.output;
  };

  const ctx: WorkflowContext = {
    workflowId: "replay",
    // The saved output came from this step, so it has the step's type.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    step: async <T>(name: string) => next(name) as T,
    runAction: async (name) => next(`action:${name}`),
    // dstack:multi-tenant
    // The saved output came from this step, so it is a list of ids.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    orgIds: async () => next("org-ids") as string[],
    // dstack:end multi-tenant
    sleep: async () => {
      next("DBOS.sleep");
    },
    // The same rule as DBOS.patch: new code at the end of history, old code when later steps exist.
    patch: async (name) => {
      const step = recorded[position];
      if (!step) return true;
      if (step.name !== `DBOS.patch-${name}`) return false;
      position += 1;
      return true;
    },
  };

  try {
    await workflow.run(ctx, history.input);
  } catch (error) {
    if (!(error instanceof ReachedEndOfHistory)) throw error;
  }
  if (position < recorded.length) {
    throw new Error(
      `${workflow.name}: the code no longer runs "${recorded[position]?.name}", which a run in progress has ` +
        "already completed. Put the change behind ctx.patch() and keep the old path.",
    );
  }
}

/** Replays a saved run from every point at which a deploy could have interrupted it. */
export async function replayHistory(workflow: WorkflowDef, history: WorkflowHistory): Promise<void> {
  for (let length = 0; length <= history.steps.length; length += 1) {
    await replayPrefix(workflow, history, length);
  }
}
