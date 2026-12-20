import { DBOS } from "@dbos-inc/dbos-sdk";

async function healthWorkflow(): Promise<string> {
  const patched = await DBOS.patch("health-workflow-v1");
  if (patched) {
    return "ok";
  }
  return "ok";
}

export const healthWorkflowRegistered = DBOS.registerWorkflow(healthWorkflow);
