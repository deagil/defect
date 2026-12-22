import type { Retention } from "./core/logs.js";

/** How long each log keeps its rows, in days. A daily timer on every server deletes older rows. */
export const retention: Retention = {
  actionLogDays: 400,
  changeLogDays: 400,
  eventLogDays: 90,
  workflowRunsDays: 90,
  idempotencyKeysDays: 30,
  errorLogDays: 90,
};
