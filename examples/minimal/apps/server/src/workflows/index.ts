import type { WorkflowDef } from "../core/workflow.js";
import { invoicePayout } from "./invoice-payout.workflow.js";

export const workflows: WorkflowDef[] = [invoicePayout];
