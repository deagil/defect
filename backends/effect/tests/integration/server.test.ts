import { request as httpRequest } from "node:http";
// defect:feature mcp
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
// defect:end mcp
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { grantPermission } from "../support/access.js";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, callAction, post, type RunningServer, signUp } from "../support/server.js";

const Page = z.object({
  groups: z.array(z.object({ fingerprint: z.string() })),
  nextCursor: z.string().nullable(),
});

describe("the running server", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;
  let pool: pg.Pool;
  let signedIn = "";

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
    pool = new pg.Pool({ connectionString: database.url });
    signedIn = (await signUp(server.url)).authorization;
  }, 60_000);
  afterAll(async () => {
    await pool.end();
    server.signal("SIGKILL");
    await server.exited;
    await database.drop();
  });

  it("answers a public action", async () => {
    const result = await callAction(server.url, "health.get", { ping: "x" });
    expect(result).toMatchObject({ status: 200, body: { status: "ok", ping: "x" } });
  });

  it("writes one JSON line per action, without its input", async () => {
    await callAction(server.url, "health.get", { ping: "secret-looking-value" });
    const lines = server
      .output()
      .split("\n")
      .filter((line) => line.trim().startsWith("{"));
    const entries = lines.map((line): Record<string, unknown> => JSON.parse(line));
    expect(entries).toContainEqual(
      expect.objectContaining({ level: "info", message: "action", action: "health.get", via: "http", ok: true }),
    );
    expect(entries.find((entry) => entry.message === "action")).toHaveProperty("durationMs");
    expect(server.output()).not.toContain("secret-looking-value");
  });

  it("signs a user up and recognises the session", async () => {
    const { userId, authorization } = await signUp(server.url);
    const session = await fetch(`${server.url}/api/auth/get-session`, { headers: { authorization } });
    expect(await session.json()).toMatchObject({ user: { id: userId } });
  });

  it.each([
    ["/api/v1/health", {}, 404, "not_found"],
    ["/api/v1/constructor", {}, 404, "not_found"],
    ["/webhooks/health.get", { ping: "x" }, 401, "unauthenticated"],
    ["/chat", { nope: true }, 400, "invalid_input"],
    ["/nowhere", {}, 404, "not_found"],
  ])("POST %s with %j gives %i", async (path, body, status, code) => {
    expect(await post(`${server.url}${path}`, body)).toMatchObject({ status, body: { error: { code } } });
  });

  it("lists errors over HTTP only for users with errors.read", async () => {
    const reader = await signUp(server.url);
    expect(await callAction(server.url, "errors.list", {}, { authorization: reader.authorization })).toMatchObject({
      status: 403,
    });
    await grantPermission(pool, reader.userId, "errors.read");
    expect(await callAction(server.url, "errors.list", {}, { authorization: reader.authorization })).toMatchObject({
      status: 200,
      body: { groups: [], occurrences: [] },
    });
  });

  describe("a list in pages", () => {
    let authorization = "";
    const inputs = { first: { limit: 2 }, second: { limit: 2, cursor: "" } };
    const overHttp = async (input: object) =>
      (await callAction(server.url, "errors.list", input, { authorization })).body;

    beforeAll(async () => {
      const reader = await signUp(server.url);
      ({ authorization } = reader);
      await grantPermission(pool, reader.userId, "errors.read");
      // defect:single-tenant
      // await pool.query(
      //   `INSERT INTO defect.error_log (id, created_at, source, fingerprint, error_type, message)
      //    SELECT gen_random_uuid(), now(), 'action', 'paged-' || n, 'E', 'x' FROM generate_series(1, 3) AS n`,
      // );
      // defect:end single-tenant
      // defect:multi-tenant
      await pool.query(
        `INSERT INTO defect.error_log (id, org_id, created_at, source, fingerprint, error_type, message)
         SELECT gen_random_uuid(), $1, now(), 'action', 'paged-' || n, 'E', 'x' FROM generate_series(1, 3) AS n`,
        [`org-of-${reader.userId}`],
      );
      // defect:end multi-tenant
      inputs.second.cursor = Page.parse(await overHttp(inputs.first)).nextCursor ?? "";
    });
    afterAll(() => pool.query("DELETE FROM defect.error_log WHERE fingerprint LIKE 'paged-%'"));

    it("gives every row once over HTTP", async () => {
      const pages = [Page.parse(await overHttp(inputs.first)), Page.parse(await overHttp(inputs.second))];
      expect(pages.map((page) => page.groups.map((group) => group.fingerprint))).toEqual([
        ["paged-3", "paged-2"],
        ["paged-1"],
      ]);
      expect(pages[1]?.nextCursor).toBeNull();
    });

    it.each(["first", "second"] as const)("gives the same %s page over chat", async (which) => {
      const input = inputs[which];
      const chat = await post(`${server.url}/chat`, { action: "errors.list", input }, { authorization });
      expect(chat).toEqual({ status: 200, body: await overHttp(input) });
    });

    // defect:feature mcp
    it.each(["first", "second"] as const)("gives the same %s page over MCP", async (which) => {
      const client = new Client({ name: "test", version: "1.0.0" });
      const requestInit = { headers: { authorization } };
      await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit }));
      const result = await client.callTool({ name: "errors.list", arguments: inputs[which] });
      const text = JSON.stringify({ ok: true, value: await overHttp(inputs[which]) });
      expect(result.content).toEqual([{ type: "text", text }]);
      await client.close();
    });
    // defect:end mcp
  });

  // defect:feature mcp
  it("lists errors over MCP for users with errors.read", async () => {
    const reader = await signUp(server.url);
    await grantPermission(pool, reader.userId, "errors.read");
    const client = new Client({ name: "test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
      requestInit: { headers: { authorization: reader.authorization } },
    });
    await client.connect(transport);
    const result = await client.callTool({ name: "errors.list", arguments: {} });
    expect(result.isError).toBe(false);
    expect(JSON.stringify(result)).toContain("groups");
    await client.close();
  });

  it("works with a standard MCP client signed in with a session token", async () => {
    const { authorization } = await signUp(server.url);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { authorization } } }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("health.get");
    const result = await client.callTool({ name: "health.get", arguments: { ping: "mcp" } });
    expect(JSON.stringify(result)).toContain("mcp");
    await client.close();
  });

  it("tells MCP clients which tools only read", async () => {
    const { authorization } = await signUp(server.url);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { authorization } } }),
    );
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === "errors.list")?.annotations).toEqual({ readOnlyHint: true });
    await client.close();
  });

  it("keeps a hidden action from MCP clients, and still serves it over HTTP", async () => {
    const { userId, authorization } = await signUp(server.url);
    await grantPermission(pool, userId, "roles.write");
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { authorization } } }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain("roles.save");
    const role = { name: "hidden-from-mcp", permissions: [] };
    const refused = await client.callTool({ name: "roles.save", arguments: { ...role, idempotencyKey: "k" } });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("roles.save cannot be run over MCP");
    await client.close();
    const saved = await pool.query("SELECT 1 FROM defect.role WHERE name = $1", [role.name]);
    expect(saved.rowCount).toBe(0);
    const overHttp = await callAction(server.url, "roles.save", role, { authorization, "idempotency-key": "k" });
    expect(overHttp).toMatchObject({ status: 200, body: role });
  });

  it("tells an MCP client that has called too often, as an error result", async () => {
    const { userId, authorization } = await signUp(server.url);
    await pool.query("INSERT INTO defect.rate_limits (key, calls, created_at) VALUES ($1, 1000000, now())", [
      `* person:${userId}`,
    ]);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { authorization } } }),
    );
    const result = await client.callTool({ name: "health.get", arguments: { ping: "x" } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("rate_limited");
    await client.close();
  });

  it("asks an MCP client without a sign-in to sign in", async () => {
    const response = await fetch(`${server.url}/mcp`, { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Bearer resource_metadata=".+\/mcp"$/);
  });
  // defect:end mcp

  it("serves the API description", async () => {
    const spec = await fetch(`${server.url}/openapi.json`);
    expect(await spec.text()).toContain("/api/v1/health");
  });

  // defect:feature docs
  it("serves the docs page, with its script pinned and checked", async () => {
    const docs = await fetch(`${server.url}/docs`);
    expect(docs.status).toBe(200);
    expect(await docs.text()).toMatch(/@scalar\/api-reference@\d+\.\d+\.\d+\/[^"]+" integrity="sha384-/);
  });
  // defect:end docs

  it("refuses a body over 1 MB", async () => {
    const result = await post(`${server.url}/chat`, { action: "x".repeat(2 * 1024 * 1024) });
    expect(result).toMatchObject({ status: 413, body: { error: { code: "too_large" } } });
  });

  it.each([
    "/api/v1/users/someone/roles",
    "/chat",
    // defect:feature mcp
    "/mcp",
    // defect:end mcp
    "/api/auth/sign-up/email",
  ])("refuses a chunked body over 1 MB sent to %s without a length", async (path) => {
    // Sends 64 KB chunks with no length until the server answers or closes, up to 4 MB.
    const sendChunked = () =>
      new Promise<{ status: number | "closed"; body: unknown }>((resolve) => {
        const request = httpRequest(`${server.url}${path}`, {
          method: "POST",
          // Signed in, so /mcp reads the body rather than asking for a sign-in.
          headers: {
            "content-type": "application/json",
            connection: "close",
            authorization: signedIn,
            "idempotency-key": "k",
          },
          agent: false,
        });
        const chunk = Buffer.alloc(64 * 1024, "x");
        let sent = 0;
        let answered = false;
        const send = (): void => {
          // Like a real client, stop sending once the server has answered.
          if (answered) return;
          while (sent < 4 * 1024 * 1024 && !request.destroyed) {
            sent += chunk.length;
            if (!request.write(chunk)) {
              request.once("drain", send);
              return;
            }
          }
          if (!request.writableEnded) request.end();
        };
        request.on("response", (response) => {
          answered = true;
          if (!request.writableEnded) request.end();
          const parts: Buffer[] = [];
          const finish = (): void => {
            const text = Buffer.concat(parts).toString();
            let body: unknown = text;
            try {
              body = JSON.parse(text);
            } catch {
              // Keep the raw text when the refusal is not JSON.
            }
            resolve({ status: response.statusCode ?? 0, body });
          };
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", finish);
          response.on("error", finish);
        });
        request.on("error", () => {
          if (!answered) resolve({ status: "closed", body: undefined });
        });
        send();
      });
    const outcome = await sendChunked();
    expect(outcome).toMatchObject({ status: 413, body: { error: { code: "too_large" } } });
    // A 413 can close a pooled fetch socket that still held an unread body; the next call may need a new one.
    const alive = await callAction(server.url, "health.get", { ping: "still up" }).catch(() =>
      callAction(server.url, "health.get", { ping: "still up" }),
    );
    expect(alive).toMatchObject({ status: 200 });
  });

  // Last, because it stops the server.
  it("exits cleanly on SIGTERM", async () => {
    server.signal("SIGTERM");
    expect(await server.exited).toBe(0);
  });
});

describe("starting and stopping", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let withoutSecret = "";
  let stoppedAtOnce: Awaited<RunningServer["exited"]>;
  const withoutReader: number[] = [];

  beforeAll(async () => {
    database = await temporaryDatabase();
    withoutSecret = await bootServer({ DATABASE_URL: database.url, BETTER_AUTH_SECRET: "" }).then(
      () => "it started",
      (error: unknown) => String(error),
    );
    const server = await bootServer({ DATABASE_URL: database.url });
    server.signal("SIGTERM");
    stoppedAtOnce = await server.exited;

    const unread = await bootServer({ DATABASE_URL: database.url });
    unread.closeOutput();
    for (let call = 0; call < 5; call += 1) {
      withoutReader.push((await callAction(unread.url, "health.get", { ping: "x" })).status);
    }
    unread.signal("SIGTERM");
    await unread.exited;
  }, 60_000);
  afterAll(() => database.drop());

  it("refuses to start without an auth secret", () => {
    expect(withoutSecret).toMatch(/BETTER_AUTH_SECRET is required/);
  });

  it("stops cleanly when told to as soon as it is listening", () => {
    expect(stoppedAtOnce).toBe(0);
  });

  it("keeps serving when nothing reads its logs any more, and does not report that as an error", async () => {
    expect(withoutReader).toEqual([200, 200, 200, 200, 200]);
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    const { rows } = await client.query("SELECT message FROM defect.error_log");
    await client.end();
    expect(rows).toEqual([]);
  });
});
