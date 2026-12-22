import { type WorkflowDef, workflowLayers } from "../core/workflow.js";
// dstack:feature email
import { sendEmail } from "./send-email.workflow.js";
// dstack:end email

/** Gives the list its type while it is empty. */
const none: Pick<WorkflowDef<never, never>, "name" | "layer" | "schedule">[] = [];

/** Every workflow, each with a saved run in histories/. */
export const workflows = [
  ...none,
  // dstack:feature email
  sendEmail,
  // dstack:end email
];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
