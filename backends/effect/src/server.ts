import { createServer } from "node:http";
import { BunHttpServer } from "@effect/platform-bun";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { accessRules } from "./access/index.js";
import { actions } from "./actions/index.js";
import { createAuth } from "./auth.js";
// dstack:feature email
import { authEmails } from "./auth-email.js";
// dstack:end email
import { declaredPermissions, syncAccess } from "./core/access.js";
import { installErrorLog } from "./core/errors.js";
import { log } from "./core/log.js";
import { DefaultRateLimit } from "./core/rate-limit.js";
import { cleanupLayer } from "./core/logs.js";
// dstack:multi-tenant
import { guardOrganisations } from "./core/org-guard.js";
// dstack:end multi-tenant
// dstack:feature email
import { Outbox } from "./core/outbox.js";
// dstack:end email
import { JsonLogs } from "./core/trace.js";
// dstack:feature workflows
import { appActions } from "./core/workflow.js";
import { clusterSecret, workflowEngineLayer } from "./core/workflow-engine.js";
// dstack:end workflows
import { createPool, databaseLayer } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { readEnv } from "./env.js";
import { rateLimit } from "./rate-limit.js";
import { IntegrationsLive } from "./integrations/index.js";
import { retention } from "./retention.js";
import { roles } from "./roles.js";
import { ServicesLive } from "./services/index.js";
import { bodyLimit } from "./surfaces/body-limit.js";
import { clientAddress } from "./surfaces/client-address.js";
import { chatRoutes } from "./surfaces/chat.js";
import { httpRoutes } from "./surfaces/http.js";
// dstack:feature mcp
import { mcpRoutes } from "./surfaces/mcp.js";
// dstack:end mcp
import { webhookSources } from "./surfaces/webhook-sources.js";
import { webhookRoutes } from "./surfaces/webhooks.js";
// dstack:feature workflows
import { SchedulesLive, WorkflowsLive } from "./workflows/index.js";
// dstack:end workflows

/** The whole app. Closing its scope stops the server first, then workflows, then the database. */
export const AppLive = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* Effect.sync(() => readEnv());
    // dstack:feature workflows
    const secret = yield* Effect.sync(() => clusterSecret(process.env, env.authSecret));
    // dstack:end workflows
    yield* Effect.promise(() => migrate(env.databaseUrl));
    const pool = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const opened = createPool(env.databaseUrl);
        installErrorLog(opened);
        return opened;
      }),
      (open) =>
        Effect.promise(() => {
          installErrorLog(undefined);
          return open.end();
        }),
    );
    // dstack:multi-tenant
    yield* Effect.promise(() => guardOrganisations(pool));
    // dstack:end multi-tenant
    // Before serving, so a permission removed from the code but still held stops the deploy.
    yield* Effect.promise(() =>
      syncAccess(pool, {
        permissions: declaredPermissions(Object.values(actions), accessRules),
        roles,
        // dstack:single-tenant
        // adminEmail: env.adminEmail,
        // dstack:end single-tenant
      }),
    );
    // dstack:feature email
    const authEmail = authEmails();
    // dstack:end email
    const actor = {
      auth: createAuth(
        pool,
        env.authSecret,
        env.authUrl,
        // dstack:feature email
        authEmail.emails,
        // dstack:end email
      ),
      testAuth: env.testAuth,
      // dstack:multi-tenant
      pool,
      // dstack:end multi-tenant
    };

    const routes = Layer.mergeAll(
      httpRoutes({ ...actor, actions }),
      // dstack:feature mcp
      mcpRoutes(actor),
      // dstack:end mcp
      chatRoutes(actor),
      webhookRoutes({ sources: webhookSources, actions }),
      bodyLimit,
      clientAddress(env.trustedProxies),
    );
    const server =
      "bun" in process.versions
        ? BunHttpServer.layer({ hostname: env.host, port: env.port })
        : NodeHttpServer.layer(createServer, { host: env.host, port: env.port });

    // dstack:feature otel
    // Loaded only when there is somewhere to send traces, so OpenTelemetry costs nothing otherwise.
    const tracing = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
      ? (yield* Effect.promise(() => import("./core/otel.js"))).tracingLayer()
      : Layer.empty;
    // dstack:end otel

    return Layer.effectDiscard(Effect.sync(() => log("info", `listening on ${env.port}`, { port: env.port }))).pipe(
      Layer.provideMerge(HttpRouter.serve(routes, { disableListenLog: true }).pipe(Layer.provide(server))),
      // dstack:feature workflows
      Layer.provideMerge(Layer.mergeAll(WorkflowsLive, SchedulesLive).pipe(Layer.provide(appActions(actions)))),
      // dstack:end workflows
      // dstack:feature email
      Layer.provideMerge(authEmail.layer),
      // dstack:end email
      // dstack:feature workflows
      Layer.provideMerge(workflowEngineLayer({ secret })),
      // dstack:end workflows
      // dstack:feature email
      Layer.provide(Outbox.layer(env.authSecret, env.authUrl)),
      // dstack:end email
      Layer.provideMerge(cleanupLayer(retention)),
      Layer.provide(ServicesLive),
      Layer.provide(Layer.succeed(DefaultRateLimit, rateLimit)),
      Layer.provide(IntegrationsLive),
      Layer.provide(databaseLayer(env.databaseUrl)),
      // dstack:feature otel
      Layer.provide(tracing),
      // dstack:end otel
      Layer.provide(JsonLogs),
    );
  }),
);
