import { once } from "node:events";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLUSTER_SECRET_HEADER } from "../../src/core/workflow-engine.js";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, type RunningServer } from "../support/server.js";

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (!address || typeof address === "string") throw new Error("no port available");
  return address.port;
}

const secret = "a-cluster-secret-that-is-long-enough-for-tests";

describe("the port servers use to talk to each other", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;
  let clusterUrl: string;

  beforeAll(async () => {
    database = await temporaryDatabase();
    const port = await freePort();
    clusterUrl = `http://127.0.0.1:${port}/`;
    server = await bootServer({ DATABASE_URL: database.url, CLUSTER_PORT: String(port), CLUSTER_SECRET: secret });
  }, 60_000);

  afterAll(async () => {
    server.signal("SIGTERM");
    await server.exited;
    await database.drop();
  });

  it("refuses a request without the secret", async () => {
    const response = await fetch(clusterUrl, { method: "POST", body: "anything" });
    expect(response.status).toBe(401);
  });

  it("refuses a request with the wrong secret", async () => {
    const headers = { [CLUSTER_SECRET_HEADER]: `${secret}-but-wrong` };
    const response = await fetch(clusterUrl, { method: "POST", body: "anything", headers });
    expect(response.status).toBe(401);
  });

  it("lets a request with the secret through to the engine", async () => {
    const response = await fetch(clusterUrl, {
      method: "POST",
      body: "",
      headers: { [CLUSTER_SECRET_HEADER]: secret },
    });
    expect(response.status).not.toBe(401);
  });
});

/** Why a server with these settings does not start. */
const refusal = (env: Record<string, string>) =>
  bootServer({ DATABASE_URL: "postgres://unused/unused", ...env }).then(
    () => "it started",
    (error: unknown) => String(error),
  );

describe("starting a server other machines can reach", () => {
  const refused = { without: "", short: "" };

  beforeAll(async () => {
    refused.without = await refusal({ CLUSTER_HOST: "10.0.0.5" });
    refused.short = await refusal({ CLUSTER_SECRET: "short" });
  }, 60_000);

  it("refuses without CLUSTER_SECRET", () => {
    expect(refused.without).toMatch(/Set CLUSTER_SECRET/);
  });

  it("refuses a short CLUSTER_SECRET", () => {
    expect(refused.short).toMatch(/at least 32 characters/);
  });
});
