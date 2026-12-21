import type { Retention } from "./core/logs.js";

/**
 * How long each log keeps its rows, in days. The daily maintenance run deletes older rows.
 * Idempotency keys are kept for the days the maintenance workflow is given.
 */
export const retention: Retention = {
  actionLogDays: 400,
  changeLogDays: 400,
  eventLogDays: 90,
  workflowRunsDays: 90,
};
