import { workflowLayers } from "../core/workflow.js";
import { invoicePayout } from "./invoice-payout.workflow.js";
// dstack:feature email
import { sendEmail } from "./send-email.workflow.js";
// dstack:end email

/** Every workflow, each with a saved run in histories/. */
export const workflows = [
  invoicePayout,
  // dstack:feature email
  sendEmail,
  // dstack:end email
];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
