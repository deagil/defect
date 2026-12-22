import { type WorkflowDef, workflowLayers } from "../core/workflow.js";

/** Every workflow, each with a saved run in histories/. */
export const workflows: Pick<WorkflowDef<never, never>, "name" | "layer" | "schedule">[] = [];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
