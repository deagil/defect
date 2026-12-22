import { workflowLayers } from "../core/workflow.js";
// dstack:feature storage
import { fileCleanup, fileRemoval } from "./files.workflow.js";
// dstack:end storage
import { invoicePayout } from "./invoice-payout.workflow.js";
// dstack:feature email
import { sendEmail } from "./send-email.workflow.js";
// dstack:end email

/** Every workflow, each with a saved run in histories/. */
export const workflows = [
  // dstack:feature storage
  fileCleanup,
  fileRemoval,
  // dstack:end storage
  invoicePayout,
  // dstack:feature email
  sendEmail,
  // dstack:end email
];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
