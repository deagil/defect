import type { WorkflowDef } from "../core/workflow.js";
import { maintenance } from "./maintenance.workflow.js";

/** Every workflow needs a saved run in histories/. */
export const workflows: WorkflowDef[] = [maintenance];
