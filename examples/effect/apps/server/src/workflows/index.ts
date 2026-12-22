import { workflowLayers } from "../core/workflow.js";
// dstack:feature storage
import { fileCleanup, fileRemoval } from "./files.workflow.js";
// dstack:end storage
import { invoicePayout } from "./invoice-payout.workflow.js";

/** Every workflow, each with a saved run in histories/. */
export const workflows = [
  // dstack:feature storage
  fileCleanup,
  fileRemoval,
  // dstack:end storage
  invoicePayout,
];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
