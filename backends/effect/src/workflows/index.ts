import { type WorkflowDef, workflowLayers } from "../core/workflow.js";
// defect:feature storage
import { fileCleanup, fileRemoval } from "./files.workflow.js";
// defect:end storage
// defect:feature email
import { sendEmail } from "./send-email.workflow.js";
// defect:end email

/** Gives the list its type while it is empty. */
const none: Pick<WorkflowDef<never, never>, "name" | "layer" | "schedule">[] = [];

/** Every workflow, each with a saved run in histories/. */
export const workflows = [
  ...none,
  // defect:feature storage
  fileCleanup,
  fileRemoval,
  // defect:end storage
  // defect:feature email
  sendEmail,
  // defect:end email
];
export const { WorkflowsLive, SchedulesLive } = workflowLayers(workflows);
