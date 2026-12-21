export const APP_NAME = "dstack-app";

// DBOS only recovers workflows that were started by the same version, so this stays
// fixed across deploys. Workflow changes are made safe with ctx.patch() instead.
export const APPLICATION_VERSION = "0.1.0";
