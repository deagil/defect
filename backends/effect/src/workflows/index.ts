import { Layer } from "effect";
import { MaintenanceLive } from "./maintenance.workflow.js";

export const WorkflowsLive = Layer.mergeAll(MaintenanceLive);
