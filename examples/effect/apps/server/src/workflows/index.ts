import { workflowLayers } from "../core/workflow.js";
// defect:feature storage
import { fileCleanup, fileRemoval } from "./files.workflow.js";
// defect:end storage
import { invoicePayout } from "./invoice-payout.workflow.js";
// defect:feature email
import { sendEmail } from "./send-email.workflow.js";
// defect:end email

/** Every workflow, each with a saved run in histories/. */
export const workflows = [
  // defect:feature storage
  fileCleanup,
  fileRemoval,
  // defect:end storage
  invoicePayout,
  // defect:feature email
  sendEmail,
  // defect:end email
];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
