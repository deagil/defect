import { Layer } from "effect";
import { Maintenance, MaintenanceLive, MaintenanceSchedule } from "./maintenance.workflow.js";

/** Every workflow needs a saved run in histories/. */
export const workflows = [Maintenance];
export const WorkflowsLive = Layer.mergeAll(MaintenanceLive);
export const SchedulesLive = Layer.mergeAll(MaintenanceSchedule);
