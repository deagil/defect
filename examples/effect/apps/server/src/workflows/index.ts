import { workflowLayers } from "../core/workflow.js";
import { invoicePayout } from "./invoice-payout.workflow.js";
import { maintenance } from "./maintenance.workflow.js";

/** Every workflow needs a saved run in histories/. */
export const workflows = [invoicePayout, maintenance];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
