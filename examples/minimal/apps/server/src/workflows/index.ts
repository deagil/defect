import type { WorkflowDef } from "../core/workflow.js";
import { invoicePayout } from "./invoice-payout.workflow.js";
import { maintenance } from "./maintenance.workflow.js";

export const workflows: WorkflowDef[] = [invoicePayout, maintenance];
