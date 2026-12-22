import { workflowLayers } from "../core/workflow.js";
import { invoicePayout } from "./invoice-payout.workflow.js";

/** Every workflow, each with a saved run in histories/. */
export const workflows = [invoicePayout];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
