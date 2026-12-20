import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { createServer } from "node:http";
import { createAuth } from "./auth.js";
import { createPool } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { chatRoutes } from "./surfaces/chat.js";
import { httpRoutes } from "./surfaces/http.js";
import { mcpRoutes } from "./surfaces/mcp.js";
import { webhookRoutes } from "./surfaces/webhooks.js";

export async function appLayer() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  await migrate(databaseUrl);
  const pool = createPool(databaseUrl);
  const auth = createAuth(
    pool,
    process.env.BETTER_AUTH_SECRET ?? "dstack-dev-secret-change-me-32chars",
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  );
  const testAuth = process.env.DSTACK_TEST_AUTH === "1";
  const port = Number(process.env.PORT ?? "3000");
  const runtime = process.env.DSTACK_RUNTIME === "node" ? "node" : "bun";

  const routesList = httpRoutes({ pool, auth, testAuth });
  const authRoute = routesList[0];
  const openapiRoute = routesList[1];
  const docsRoute = routesList[2];
  const actionRoute = routesList[3];
  if (!authRoute || !openapiRoute || !docsRoute || !actionRoute) {
    throw new Error("http routes failed to register");
  }
  const routes = Layer.mergeAll(
    authRoute,
    openapiRoute,
    docsRoute,
    actionRoute,
    mcpRoutes({ pool, testAuth }),
    chatRoutes({ pool }),
    webhookRoutes({ pool }),
  );

  const server =
    runtime === "node" ? NodeHttpServer.layer(createServer, { port }) : BunHttpServer.layer({ port });

  return { routes, server };
}
