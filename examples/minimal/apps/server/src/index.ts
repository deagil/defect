import { reportError } from "./core/errors.js";
import { log } from "./core/log.js";
import { loadDotEnv } from "./env.js";
import { startServer } from "./server.js";

loadDotEnv();

// Errors nothing else caught. The process may be in a bad state, so it stops after reporting one.
process.on("unhandledRejection", (reason) => {
  void reportError({ source: "process", sourceRef: "unhandledRejection", error: reason });
});
process.on("uncaughtException", (error) => {
  void reportError({ source: "process", sourceRef: "uncaughtException", error }).finally(() => process.exit(1));
});
const starting = startServer();

const SHUTDOWN_LIMIT_MS = 20_000;
let stopping = false;

async function shutDown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log("info", `${signal} received, finishing work in progress`, { signal });
  setTimeout(() => {
    log("error", "shutdown took too long");
    process.exit(1);
  }, SHUTDOWN_LIMIT_MS).unref();
  // A signal may arrive while the server is still starting.
  const server = await starting;
  await server.stop();
  process.exit(0);
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    shutDown(signal).catch((error: unknown) => {
      log("error", "shutdown failed", { error });
      process.exit(1);
    });
  });
}

await starting;
