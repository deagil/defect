import { Layer } from "effect";
import { InvoicePayout, InvoicePayoutLive } from "./invoice-payout.workflow.js";
import { Maintenance, MaintenanceLive, MaintenanceSchedule } from "./maintenance.workflow.js";

/** Every workflow needs a saved run in histories/. */
export const workflows = [InvoicePayout, Maintenance];
export const WorkflowsLive = Layer.mergeAll(InvoicePayoutLive, MaintenanceLive);
export const SchedulesLive = Layer.mergeAll(MaintenanceSchedule);
