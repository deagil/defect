import type { WorkflowDef } from "../core/workflow.js";
import { maintenance } from "./maintenance.workflow.js";

export const workflows: WorkflowDef[] = [maintenance];
