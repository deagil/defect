import { reportError } from "./core/errors.js";
import { log } from "./core/log.js";
import { BunRuntime } from "@effect/platform-bun";
import { NodeRuntime } from "@effect/platform-node";
import { Cause, Exit, Layer, type Runtime } from "effect";
import { loadDotEnv } from "./env.js";
import { AppLive } from "./server.js";
import { JsonLogs } from "./core/trace.js";

loadDotEnv();

// Errors nothing else caught. The process may be in a bad state, so it stops after reporting one.
process.on("unhandledRejection", (reason) => {
  void reportError({ source: "process", sourceRef: "unhandledRejection", error: reason });
});
process.on("uncaughtException", (error) => {
  void reportError({ source: "process", sourceRef: "uncaughtException", error }).finally(() => process.exit(1));
});

/** A signal interrupts the app and lets it close in order, so that counts as success. */
const teardown: Runtime.Teardown = (exit, onExit) => {
  const stoppedCleanly = Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause);
  onExit(stoppedCleanly ? 0 : 1);
};

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    log("info", `${signal} received, finishing work in progress`, { signal });
  });
}

const main = Layer.launch(AppLive.pipe(Layer.provide(JsonLogs)));
if ("bun" in process.versions) BunRuntime.runMain(main, { teardown });
else NodeRuntime.runMain(main, { teardown });
