import { BunRuntime } from "@effect/platform-bun";
import { NodeRuntime } from "@effect/platform-node";
import { Cause, Exit, Layer, type Runtime } from "effect";
import { loadDotEnv } from "./env.js";
import { AppLive } from "./server.js";

loadDotEnv();

/** A signal interrupts the app and lets it close in order, so that counts as success. */
const teardown: Runtime.Teardown = (exit, onExit) => {
  const stoppedCleanly = Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause);
  onExit(stoppedCleanly ? 0 : 1);
};

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, finishing work in progress`);
  });
}

const main = Layer.launch(AppLive);
if ("bun" in process.versions) BunRuntime.runMain(main, { teardown });
else NodeRuntime.runMain(main, { teardown });
