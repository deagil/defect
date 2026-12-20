import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createAuth } from "./auth.js";
import { createDb, createPool } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { readEnv } from "./env.js";
import { createChatApp } from "./surfaces/chat.js";
import { createHttpApp } from "./surfaces/http.js";
import { createMcpApp } from "./surfaces/mcp.js";
import { createWebhookApp } from "./surfaces/webhooks.js";
import { bindWorkflowDb, launchWorkflowRuntime } from "./workflows/index.js";

export async function createApp() {
  const env = readEnv();
  await migrate(env.databaseUrl);
  const pool = createPool(env.databaseUrl);
  const db = createDb(pool);
  bindWorkflowDb(db);
  const auth = createAuth(db, env.authSecret, env.authUrl);
  await launchWorkflowRuntime(env.databaseUrl);

  const app = new Hono();
  app.route("/", createHttpApp({ db, auth, testAuth: env.testAuth }));
  app.route("/", createMcpApp({ db, testAuth: env.testAuth }));
  app.route("/", createChatApp({ db }));
  app.route("/", createWebhookApp({ db }));
  return { app, env, pool };
}

export async function startServer(): Promise<void> {
  const { app, env } = await createApp();
  if (env.runtime === "bun" && "Bun" in globalThis) {
    const bunRuntime = Reflect.get(globalThis, "Bun");
    if (bunRuntime && typeof bunRuntime === "object" && "serve" in bunRuntime && typeof bunRuntime.serve === "function") {
      bunRuntime.serve({ port: env.port, fetch: app.fetch });
      console.log(`dstack classic listening on ${env.port} (bun)`);
      return;
    }
  }
  serve({ fetch: app.fetch, port: env.port });
  console.log(`dstack classic listening on ${env.port} (node)`);
}
