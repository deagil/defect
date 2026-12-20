import { DBOS } from "@dbos-inc/dbos-sdk";

export const APPLICATION_VERSION = "0.1.0";

export async function launchWorkflowRuntime(databaseUrl: string): Promise<void> {
  DBOS.setConfig({
    name: "dstack-classic",
    systemDatabaseUrl: databaseUrl,
    applicationVersion: APPLICATION_VERSION,
  });
  await DBOS.launch();
}
