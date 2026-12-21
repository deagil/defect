import { once } from "node:events";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { actions } from "./actions/index.js";
import { createAuth } from "./auth.js";
import { declaredPermissions, syncAccess } from "./core/access.js";
import { installErrorLog, reportError } from "./core/errors.js";
import { log } from "./core/log.js";
import { startCleanup } from "./core/logs.js";
import { err } from "./core/result.js";
// dstack:feature workflows
import { startWorkflowRuntime } from "./core/workflow-runtime.js";
// dstack:end workflows
import { createDb, createPool } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { readEnv } from "./env.js";
import { retention } from "./retention.js";
import { roles } from "./roles.js";
import { bodyLimit } from "./surfaces/body-limit.js";
import { createChatApp } from "./surfaces/chat.js";
import { createHttpApp, sendResult } from "./surfaces/http.js";
// dstack:feature mcp
import { createMcpApp } from "./surfaces/mcp.js";
// dstack:end mcp
import { createWebhookApp } from "./surfaces/webhooks.js";
// dstack:feature workflows
import { workflows } from "./workflows/index.js";
// dstack:end workflows

type Listener = { stop: () => Promise<void> };
type BunServe = (options: { hostname: string; port: number; fetch: Hono["fetch"] }) => Listener;

async function listen(app: Hono, hostname: string, port: number): Promise<Listener> {
  if ("Bun" in globalThis) {
    // Typed here so that Node apps do not need Bun's type package.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const bun = Reflect.get(globalThis, "Bun") as { serve: BunServe };
    return bun.serve({ hostname, port, fetch: app.fetch });
  }

  const server = serve({ fetch: app.fetch, hostname, port });
  await once(server, "listening");
  return {
    stop: async () => {
      const closed = once(server, "close");
      server.close();
      // Clients keep connections open after their last response, which would hold up the exit.
      const closeIdle = setInterval(() => {
        if ("closeIdleConnections" in server) server.closeIdleConnections();
      }, 50);
      await closed;
      clearInterval(closeIdle);
    },
  };
}

export async function startServer(): Promise<Listener> {
  const env = readEnv();
  // dstack:feature otel
  // Loaded only when there is somewhere to send traces, so OpenTelemetry costs nothing otherwise.
  const tracing = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ? (await import("./core/otel.js")).startTracing() : undefined;
  // dstack:end otel
  await migrate(env.databaseUrl);
  const pool = createPool(env.databaseUrl);
  // Before serving, so a permission removed from the code but still held stops the deploy.
  await syncAccess(pool, {
    permissions: declaredPermissions(Object.values(actions)),
    roles,
    // dstack:single-tenant
    // adminEmail: env.adminEmail,
    // dstack:end single-tenant
  });
  const db = createDb(pool);
  installErrorLog(pool);
  const auth = createAuth(db, env.authSecret, env.authUrl);
  const cleanup = startCleanup(db, retention);
  // dstack:feature workflows
  const runtime = await startWorkflowRuntime({ databaseUrl: env.databaseUrl, db, actions, workflows });
  // dstack:end workflows

  const app = new Hono();
  app.use(bodyLimit());
  app.onError((error, c) => {
    void reportError({ source: "process", sourceRef: `${c.req.method} ${c.req.path}`, error });
    return sendResult(c, err("internal", "Something went wrong"));
  });
  app.notFound((c) => sendResult(c, err("not_found", "No such route")));

  const actor = {
    auth,
    testAuth: env.testAuth,
    // dstack:multi-tenant
    pool,
    // dstack:end multi-tenant
  };
  app.route("/", createHttpApp({ db, ...actor }));
  // dstack:feature mcp
  app.route("/", createMcpApp({ db, ...actor }));
  // dstack:end mcp
  app.route("/", createChatApp({ db, ...actor }));
  app.route("/", createWebhookApp({ db }));

  const listener = await listen(app, env.host, env.port);
  log("info", `listening on ${env.port}`, { port: env.port });

  return {
    // Order matters: finish requests, then workflow steps, then close the database they use.
    stop: async () => {
      await listener.stop();
      // dstack:feature workflows
      await runtime.stop();
      // dstack:end workflows
      cleanup.stop();
      installErrorLog(undefined);
      await pool.end();
      // dstack:feature otel
      await tracing?.stop();
      // dstack:end otel
    },
  };
}
