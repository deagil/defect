import { createServer } from "node:net";
import { BunClusterSocket } from "@effect/platform-bun";
import { NodeClusterSocket } from "@effect/platform-node";
import { Effect, Layer, Option } from "effect";
import { ClusterWorkflowEngine, RunnerAddress } from "effect/cluster";
import { Digest } from "effect/crypto";

const freePort = Effect.callback<number>((resume) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const address = probe.address();
    probe.close(() => {
      resume(
        address && typeof address === "object"
          ? Effect.succeed(address.port)
          : Effect.die(new Error("no free port for the workflow engine")),
      );
    });
  });
});

/**
 * Runs workflows and schedules, with their state in Postgres. Servers that share a database share
 * the work: each run belongs to one server at a time, and moves if that server stops.
 *
 * Servers also talk to each other directly. By default they use 127.0.0.1 and a free port, which
 * suits one machine. Across machines, set CLUSTER_HOST to an address the others can reach. That
 * port has no authentication, so it must be on a private network.
 */
export const workflowEngineLayer = Layer.unwrap(
  Effect.gen(function* () {
    const host = process.env.CLUSTER_HOST ?? "127.0.0.1";
    const port = process.env.CLUSTER_PORT ? Number(process.env.CLUSTER_PORT) : yield* freePort;
    const shardingConfig = {
      runnerAddress: Option.some(RunnerAddress.make(host, port)),
      // How soon the others notice a crashed server and take over its runs. The default is a minute.
      runnerHealthCheckInterval: "5 seconds" as const,
      // The longest a workflow started on another server waits to begin. The default is 10 seconds.
      entityMessagePollInterval: "1 second" as const,
      // How long a server that died without stopping keeps its workflows. Until then they
      // wait, so a crash recovers in about this long. The default is 35 seconds. Each server
      // renews its hold every 3 seconds, so one that stalls for over 10 seconds hands its
      // workflows to the others, which is safe because steps are recorded before they're skipped.
      shardLockExpiration: "10 seconds" as const,
      shardLockRefreshInterval: "3 seconds" as const,
    };
    const sharding =
      "bun" in process.versions
        ? BunClusterSocket.layer({ storage: "sql", shardingConfig })
        : NodeClusterSocket.layer({ storage: "sql", shardingConfig });
    return ClusterWorkflowEngine.layer.pipe(Layer.provideMerge(sharding), Layer.provide(Digest.layerWebCrypto));
  }),
);
