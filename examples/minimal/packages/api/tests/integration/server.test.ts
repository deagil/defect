import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, post, type RunningServer, signUp } from "../support/server.js";

describe("the running server", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
  }, 60_000);
  afterAll(async () => {
    server.signal("SIGKILL");
    await server.exited;
    await database.drop();
  });

  it("answers a public action", async () => {
    const result = await post(`${server.url}/actions/health.get`, { ping: "x" });
    expect(result).toMatchObject({ status: 200, body: { ok: true, value: { status: "ok", ping: "x" } } });
  });

  it("signs a user up and recognises the session", async () => {
    const { userId, authorization } = await signUp(server.url);
    const session = await fetch(`${server.url}/api/auth/get-session`, { headers: { authorization } });
    expect(await session.json()).toMatchObject({ user: { id: userId } });
  });

  it.each([
    ["/actions/health.get", "{not json", 400, "invalid_input"],
    ["/actions/health.get", {}, 400, "invalid_input"],
    ["/actions/nope", {}, 404, "not_found"],
    ["/actions/constructor", {}, 404, "not_found"],
    ["/webhooks/health.get", { ping: "x" }, 401, "unauthenticated"],
    ["/chat", { nope: true }, 400, "invalid_input"],
    ["/nowhere", {}, 404, "not_found"],
  ])("POST %s with %j gives %i", async (path, body, status, code) => {
    expect(await post(`${server.url}${path}`, body)).toMatchObject({ status, body: { ok: false, error: { code } } });
  });

  it("works with a standard MCP client", async () => {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("health.get");
    const result = await client.callTool({ name: "health.get", arguments: { ping: "mcp" } });
    expect(JSON.stringify(result)).toContain("mcp");
    await client.close();
  });

  it("serves the API description", async () => {
    const spec = await fetch(`${server.url}/openapi.json`);
    expect(await spec.text()).toContain("/actions/health.get");
    expect((await fetch(`${server.url}/docs`)).status).toBe(200);
  });

  it("refuses to start without an auth secret", async () => {
    const boot = bootServer({ DATABASE_URL: database.url, BETTER_AUTH_SECRET: "" });
    await expect(boot).rejects.toThrow(/BETTER_AUTH_SECRET is required/);
  });

  it("stops cleanly when told to as soon as it is listening", async () => {
    const other = await bootServer({ DATABASE_URL: database.url });
    other.signal("SIGTERM");
    expect(await other.exited).toBe(0);
  });

  // Last, because it stops the server.
  it("exits cleanly on SIGTERM", async () => {
    server.signal("SIGTERM");
    expect(await server.exited).toBe(0);
  });
});
