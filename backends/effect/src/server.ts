import { createServer } from "node:http";
import { BunHttpServer } from "@effect/platform-bun";
import { NodeHttpServer } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { actions } from "./actions/index.js";
import { createAuth } from "./auth.js";
import { AppActions } from "./core/workflow.js";
import { clusterSecret, workflowEngineLayer } from "./core/workflow-engine.js";
import { createPool, databaseLayer } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { readEnv } from "./env.js";
import { bodyLimit } from "./surfaces/body-limit.js";
import { chatRoutes } from "./surfaces/chat.js";
import { httpRoutes } from "./surfaces/http.js";
// dstack:feature mcp
import { mcpRoutes } from "./surfaces/mcp.js";
// dstack:end mcp
import { webhookRoutes } from "./surfaces/webhooks.js";
import { SchedulesLive, WorkflowsLive } from "./workflows/index.js";

/** The whole app. Closing its scope stops the server first, then workflows, then the database. */
export const AppLive = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* Effect.sync(() => readEnv());
    const secret = yield* Effect.sync(() => clusterSecret(process.env, env.authSecret));
    yield* Effect.promise(() => migrate(env.databaseUrl));
    const pool = yield* Effect.acquireRelease(
      Effect.sync(() => createPool(env.databaseUrl)),
      (open) => Effect.promise(() => open.end()),
    );
    const actor = { auth: createAuth(pool, env.authSecret, env.authUrl), testAuth: env.testAuth };

    const routes = Layer.mergeAll(
      httpRoutes(actor),
      // dstack:feature mcp
      mcpRoutes(actor),
      // dstack:end mcp
      chatRoutes(actor),
      webhookRoutes(),
      bodyLimit,
    );
    const server =
      "bun" in process.versions
        ? BunHttpServer.layer({ hostname: env.host, port: env.port })
        : NodeHttpServer.layer(createServer, { host: env.host, port: env.port });

    return Layer.effectDiscard(Console.log(`listening on ${env.port}`)).pipe(
      Layer.provideMerge(HttpRouter.serve(routes, { disableListenLog: true }).pipe(Layer.provide(server))),
      Layer.provideMerge(
        Layer.mergeAll(WorkflowsLive, SchedulesLive).pipe(Layer.provide(Layer.succeed(AppActions, actions))),
      ),
      Layer.provideMerge(workflowEngineLayer({ secret })),
      Layer.provide(databaseLayer(env.databaseUrl)),
    );
  }),
);
