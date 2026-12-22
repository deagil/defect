import { workflowLayers } from "../core/workflow.js";
import { maintenance } from "./maintenance.workflow.js";

/** Every workflow needs a saved run in histories/. */
export const workflows = [maintenance];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
