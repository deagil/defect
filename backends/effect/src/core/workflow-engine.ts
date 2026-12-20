import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { BunHttpServer } from "@effect/platform-bun";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, Option } from "effect";
import {
  ClusterWorkflowEngine,
  HttpRunner,
  RunnerAddress,
  RunnerHealth,
  Runners,
  ShardingConfig,
  SqlMessageStorage,
  SqlRunnerStorage,
} from "effect/cluster";
import { Digest } from "effect/crypto";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { RpcSerialization } from "effect/rpc";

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

/** The header every request between servers carries. */
export const CLUSTER_SECRET_HEADER = "dstack-cluster-secret";

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "::1" || host.startsWith("127.");
}

/**
 * The secret servers prove to each other. Across machines it must be set as CLUSTER_SECRET. On one
 * machine it can be derived from the auth secret, which every server of the app already shares.
 */
export function clusterSecret(env: NodeJS.ProcessEnv, authSecret: string): string {
  const host = env.CLUSTER_HOST ?? "127.0.0.1";
  const secret = env.CLUSTER_SECRET;
  if (secret !== undefined) {
    if (secret.length < 32) throw new Error("CLUSTER_SECRET must be at least 32 characters");
    return secret;
  }
  if (!isLoopback(host)) {
    throw new Error(`CLUSTER_HOST is ${host}, so other machines can reach this server. Set CLUSTER_SECRET too`);
  }
  return createHmac("sha256", authSecret).update("dstack cluster").digest("base64url");
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Turns away any request that does not carry the secret, before it reaches the workflow engine. */
function requireSecret(secret: string) {
  const expected = digest(secret);
  return HttpRouter.middleware(
    (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const given = request.headers[CLUSTER_SECRET_HEADER];
        // Comparing digests keeps the time taken the same whatever was sent.
        if (given === undefined || !timingSafeEqual(digest(given), expected)) {
          return HttpServerResponse.empty({ status: 401 });
        }
        return yield* httpEffect;
      }),
    { global: true },
  );
}

/**
 * Runs workflows and schedules, with their state in Postgres. Servers that share a database share
 * the work: each run belongs to one server at a time, and moves if that server stops.
 *
 * Servers also talk to each other over HTTP, on CLUSTER_HOST:CLUSTER_PORT (by default 127.0.0.1
 * and a free port, which suits one machine). Every request carries the cluster secret, and
 * requests without it are refused. The traffic is not encrypted, so across machines keep the port
 * on a private network or an encrypted one such as WireGuard.
 */
export function workflowEngineLayer(options: { secret: string }) {
  return Layer.unwrap(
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

      const listener =
        "bun" in process.versions
          ? BunHttpServer.layer({ hostname: host, port })
          : NodeHttpServer.layer(createHttpServer, { host, port });
      const client = Layer.effect(
        HttpClient.HttpClient,
        Effect.map(HttpClient.HttpClient, (inner) =>
          HttpClient.mapRequest(inner, HttpClientRequest.setHeader(CLUSTER_SECRET_HEADER, options.secret)),
        ),
      ).pipe(Layer.provide(FetchHttpClient.layer));
      const clientProtocol = HttpRunner.layerClientProtocolHttp({ path: "/" }).pipe(Layer.provide(client));

      const runner = HttpRouter.serve(
        Layer.mergeAll(HttpRunner.layerHttpOptions({ path: "/" }), requireSecret(options.secret)),
        { disableLogger: true, disableListenLog: true },
      ).pipe(Layer.provide(clientProtocol), Layer.provide(listener));
      const health = RunnerHealth.layerPing.pipe(Layer.provide(Runners.layerRpc), Layer.provide(clientProtocol));

      const sharding = runner.pipe(
        Layer.provide(health),
        Layer.provideMerge(SqlMessageStorage.layer),
        Layer.provide(Layer.orDie(SqlRunnerStorage.layer)),
        Layer.provide(ShardingConfig.layerFromEnv(shardingConfig)),
        Layer.provide(RpcSerialization.layerSchemaBinary()),
      );
      return ClusterWorkflowEngine.layer.pipe(Layer.provideMerge(sharding), Layer.provide(Digest.layerWebCrypto));
    }),
  );
}
