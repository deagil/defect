import { createServer } from "node:http";
import { BunHttpServer } from "@effect/platform-bun";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { accessRules } from "./access/index.js";
import { actions } from "./actions/index.js";
import { createAuth } from "./auth.js";
// defect:feature email
import { authEmails } from "./auth-email.js";
// defect:end email
// defect:feature assistant
import { AssistantRuns } from "./core/assistant-runs.js";
// defect:end assistant
import { declaredPermissions, syncAccess } from "./core/access.js";
import { installErrorLog } from "./core/errors.js";
import { log } from "./core/log.js";
import { DefaultRateLimit } from "./core/rate-limit.js";
import { cleanupLayer } from "./core/logs.js";
// defect:multi-tenant
import { guardOrganisations } from "./core/org-guard.js";
// defect:end multi-tenant
// defect:feature email
import { Outbox } from "./core/outbox.js";
// defect:end email
import { JsonLogs } from "./core/trace.js";
// defect:feature workflows
import { appActions } from "./core/workflow.js";
import { clusterSecret, workflowEngineLayer } from "./core/workflow-engine.js";
// defect:end workflows
import { createPool, databaseLayer } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { readEnv } from "./env.js";
import { rateLimit } from "./rate-limit.js";
import { IntegrationsLive } from "./integrations/index.js";
import { retention } from "./retention.js";
import { roles } from "./roles.js";
import { ServicesLive } from "./services/index.js";
// defect:feature assistant
import { assistantRoutes } from "./surfaces/assistant.js";
// defect:end assistant
import { bodyLimit } from "./surfaces/body-limit.js";
import { clientAddress } from "./surfaces/client-address.js";
import { chatRoutes } from "./surfaces/chat.js";
import { httpRoutes } from "./surfaces/http.js";
// defect:feature mcp
import { mcpRoutes } from "./surfaces/mcp.js";
// defect:end mcp
import { webhookSources } from "./surfaces/webhook-sources.js";
import { webhookRoutes } from "./surfaces/webhooks.js";
// defect:feature workflows
import { SchedulesLive, WorkflowsLive } from "./workflows/index.js";
// defect:end workflows

/** The whole app. Closing its scope stops the server first, then workflows, then the database. */
export const AppLive = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* Effect.sync(() => readEnv());
    // defect:feature workflows
    const secret = yield* Effect.sync(() => clusterSecret(process.env, env.authSecret));
    // defect:end workflows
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
    // defect:multi-tenant
    yield* Effect.promise(() => guardOrganisations(pool));
    // defect:end multi-tenant
    // Before serving, so a permission removed from the code but still held stops the deploy.
    yield* Effect.promise(() =>
      syncAccess(pool, {
        permissions: declaredPermissions(Object.values(actions), accessRules),
        roles,
        // defect:single-tenant
        // adminEmail: env.adminEmail,
        // defect:end single-tenant
      }),
    );
    // defect:feature email
    const authEmail = authEmails();
    // defect:end email
    const actor = {
      auth: createAuth(
        pool,
        env.authSecret,
        env.authUrl,
        // defect:feature email
        authEmail.emails,
        // defect:end email
      ),
      testAuth: env.testAuth,
      // defect:multi-tenant
      pool,
      // defect:end multi-tenant
    };

    const routes = Layer.mergeAll(
      httpRoutes({ ...actor, actions }),
      // defect:feature mcp
      mcpRoutes(actor),
      // defect:end mcp
      chatRoutes(actor),
      // defect:feature assistant
      assistantRoutes({ ...actor, actions }),
      // defect:end assistant
      webhookRoutes({ sources: webhookSources, actions }),
      bodyLimit,
      clientAddress(env.trustedProxies),
    );
    const server =
      "bun" in process.versions
        ? BunHttpServer.layer({ hostname: env.host, port: env.port })
        : NodeHttpServer.layer(createServer, { host: env.host, port: env.port });

    // defect:feature otel
    // Loaded only when there is somewhere to send traces, so OpenTelemetry costs nothing otherwise.
    const tracing = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
      ? (yield* Effect.promise(() => import("./core/otel.js"))).tracingLayer()
      : Layer.empty;
    // defect:end otel

    return Layer.effectDiscard(Effect.sync(() => log("info", `listening on ${env.port}`, { port: env.port }))).pipe(
      Layer.provideMerge(HttpRouter.serve(routes, { disableListenLog: true }).pipe(Layer.provide(server))),
      // defect:feature assistant
      Layer.provide(AssistantRuns.layer),
      // defect:end assistant
      // defect:feature workflows
      Layer.provideMerge(Layer.mergeAll(WorkflowsLive, SchedulesLive).pipe(Layer.provide(appActions(actions)))),
      // defect:end workflows
      // defect:feature email
      Layer.provideMerge(authEmail.layer),
      // defect:end email
      // defect:feature workflows
      Layer.provideMerge(workflowEngineLayer({ secret })),
      // defect:end workflows
      // defect:feature email
      Layer.provide(Outbox.layer(env.authSecret, env.authUrl)),
      // defect:end email
      Layer.provideMerge(cleanupLayer(retention)),
      Layer.provide(ServicesLive),
      Layer.provide(Layer.succeed(DefaultRateLimit, rateLimit)),
      Layer.provide(IntegrationsLive),
      Layer.provide(databaseLayer(env.databaseUrl)),
      // defect:feature otel
      Layer.provide(tracing),
      // defect:end otel
      Layer.provide(JsonLogs),
    );
  }),
);
