import pg from "pg";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { applyRetention } from "../../src/core/logs.js";
import { DefaultRateLimit } from "../../src/core/rate-limit.js";
import { runAction } from "../../src/core/runner.js";
import { databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { rateLimit } from "../../src/rate-limit.js";
import { retention } from "../../src/retention.js";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, callAction, fromNewAddress, post, type RunningServer, signUp } from "../support/server.js";

const from = (address: string) => ({ "x-forwarded-for": address });
const limited = { error: { code: "rate_limited", message: expect.stringMatching(/Try again in \d+ second/) } };

const health = (server: RunningServer | undefined, headers: Record<string, string>) =>
  callAction(server?.url ?? "", "health.get", { ping: "x" }, headers);
/** With a wrong password, so 401 unless it is refused sooner. */
const signIn = (server: RunningServer | undefined, headers: Record<string, string>) =>
  fetch(`${server?.url}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: server?.url ?? "", ...headers },
    body: JSON.stringify({ email: "nobody@example.com", password: "a-wrong-password" }),
  }).then(({ status }) => status);

describe("two servers on one database", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: pg.Pool;
  let servers: RunningServer[] = [];
  /** Has nothing in TRUSTED_PROXIES, so it believes no header. */
  let direct: RunningServer;

  /** As if this caller had just made every call they may. */
  const useUp = (who: string) =>
    pool.query("INSERT INTO dstack.rate_limits (key, calls, created_at) VALUES ($1, $2, now())", [
      `* ${who}`,
      rateLimit.calls,
    ]);

  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = new pg.Pool({ connectionString: database.url });
    const env = { DATABASE_URL: database.url };
    // One after the other, because the first one makes the tables.
    servers = [await bootServer(env)];
    const more = await Promise.all([bootServer(env), bootServer({ ...env, TRUSTED_PROXIES: "" })]);
    servers.push(more[0]);
    direct = more[1];
  }, 60_000);
  afterAll(async () => {
    await pool.end();
    for (const server of [...servers, direct]) server.signal("SIGKILL");
    await Promise.all([...servers, direct].map((server) => server.exited));
    await database.drop();
  });

  it("share one limit, to the call, however many calls arrive at once", async () => {
    const extra = 20;
    const statuses: number[] = [];
    const calls = Array.from({ length: rateLimit.calls + extra }, (_, index) => index);
    const work = async () => {
      for (let index = calls.pop(); index !== undefined; index = calls.pop()) {
        statuses.push((await health(servers[index % 2], from("192.0.2.1"))).status);
      }
    };
    await Promise.all(Array.from({ length: 20 }, work));
    expect(statuses.filter((status) => status === 200)).toHaveLength(rateLimit.calls);
    expect(statuses.filter((status) => status === 429)).toHaveLength(extra);
    // Someone else is not affected.
    expect(await health(servers[0], from("192.0.2.2"))).toMatchObject({ status: 200 });
  });

  it("say when to try again", async () => {
    await useUp("address:192.0.2.3");
    const response = await fetch(`${servers[0]?.url}/api/v1/health?ping=x`, { headers: from("192.0.2.3") });
    expect(response.status).toBe(429);
    const wait = Number(response.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(rateLimit.seconds);
    expect(await response.json()).toMatchObject({ error: { ...limited.error, details: { retryAfter: wait } } });
  });

  it("are not fooled by a forged address", async () => {
    // The proxy adds the real address at the end, after whatever the caller sent.
    await useUp("address:192.0.2.4");
    expect(await health(servers[0], from("198.51.100.1, 192.0.2.4"))).toMatchObject({ status: 429, body: limited });
    expect(await health(servers[0], { ...from("192.0.2.4"), "x-real-ip": "198.51.100.1" })).toMatchObject({
      status: 429,
    });
    // Without a proxy, the header is only something the caller wrote.
    await useUp("address:127.0.0.1");
    expect(await health(direct, fromNewAddress())).toMatchObject({ status: 429, body: limited });
    expect(await health(direct, fromNewAddress())).toMatchObject({ status: 429, body: limited });
    expect(direct.output().match(/add its address to TRUSTED_PROXIES/g)).toHaveLength(1);
  });

  it("count a whole IPv6 network as one address", async () => {
    await useUp("address:2001:db8:1:2::/64");
    expect(await health(servers[0], from("2001:db8:1:2:aaaa::1"))).toMatchObject({ status: 429 });
    expect(await health(servers[0], from("2001:db8:1:3::1"))).toMatchObject({ status: 200 });
  });

  it("limit a person over HTTP and chat together, wherever they call from", async () => {
    const [first, second] = servers;
    if (!first || !second) throw new Error("no servers");
    const { userId, authorization } = await signUp(first.url);
    await useUp(`person:${userId}`);
    expect(await callAction(first.url, "errors.list", {}, { authorization, ...fromNewAddress() })).toMatchObject({
      status: 429,
      body: limited,
    });
    const chat = await post(`${second.url}/chat`, { action: "health.get", input: { ping: "x" } }, { authorization });
    expect(chat).toMatchObject({ status: 429, body: limited });
  });

  it("limit signing in by address, together", async () => {
    const guess = (index: number) => signIn(servers[index % 2], from(`198.51.100.${index}, 192.0.2.5`));
    expect([await guess(1), await guess(2), await guess(3), await guess(4)]).toEqual([401, 401, 401, 429]);
    const { rows } = await pool.query("SELECT count FROM auth.rate_limit WHERE key LIKE '192.0.2.5|%'");
    expect(rows).toEqual([{ count: 3 }]);
    expect(await signIn(servers[0], from("192.0.2.6"))).toBe(401);
    const forged: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) forged.push(await signIn(direct, fromNewAddress()));
    expect(forged).toEqual([401, 401, 401, 429]);
  });
});

const action = { kind: "read", access: "public", description: "x", input: Schema.Struct({}) } as const;
const Done = Schema.Struct({ done: Schema.Boolean });
const handler = () => Effect.succeed({ done: true });
const actions = actionRegistry([
  defineAction({ ...action, name: "a.default", http: "GET /a", output: Done, handler }),
  defineAction({ ...action, name: "b.default", http: "GET /b", output: Done, handler }),
  defineAction({
    ...action,
    name: "c.own",
    http: "GET /c",
    output: Done,
    handler,
    rateLimit: { calls: 1, seconds: 60 },
  }),
  defineAction({ ...action, name: "d.none", http: "GET /d", output: Done, handler, rateLimit: false }),
  defineAction({
    name: "e.write",
    kind: "write",
    http: "POST /e",
    access: "public",
    description: "x",
    input: Schema.Struct({}),
    output: Done,
    rateLimit: { calls: 1, seconds: 60 },
    handler,
  }),
]);

describe("limits of actions", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: pg.Pool;
  const start = () =>
    ManagedRuntime.make(
      Layer.mergeAll(
        databaseLayer(database.url),
        WorkflowEngine.layerMemory,
        Layer.succeed(DefaultRateLimit, { calls: 2, seconds: 60 }),
      ),
    );
  let runtime: ReturnType<typeof start>;
  const call = async (name: string, ip: string, via: "http" | "webhook" = "http") => {
    const id = crypto.randomUUID();
    const result = await runtime.runPromise(
      runAction(
        actions,
        name,
        {},
        {
          actorId: null,
          // dstack:multi-tenant
          orgId: null,
          // dstack:end multi-tenant
          requestId: id,
          idempotencyKey: id,
          via,
          ip,
        },
      ),
    );
    return result.ok ? "ok" : result.error.code;
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = new pg.Pool({ connectionString: database.url });
    runtime = start();
  });
  afterAll(async () => {
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });

  it("share the default, except for an action with its own limit or none", async () => {
    const ip = "192.0.2.10";
    expect([await call("a.default", ip), await call("b.default", ip), await call("a.default", ip)]).toEqual([
      "ok",
      "ok",
      "rate_limited",
    ]);
    expect([await call("c.own", ip), await call("c.own", ip)]).toEqual(["ok", "rate_limited"]);
    expect([await call("d.none", ip), await call("d.none", ip), await call("d.none", ip)]).toEqual(["ok", "ok", "ok"]);
  });

  it("start again once the time is over", async () => {
    const ip = "192.0.2.11";
    expect([await call("c.own", ip), await call("c.own", ip)]).toEqual(["ok", "rate_limited"]);
    await pool.query("UPDATE dstack.rate_limits SET created_at = now() - interval '61 seconds'");
    expect([await call("c.own", ip), await call("c.own", ip)]).toEqual(["ok", "rate_limited"]);
  });

  it("do not count calls the server lets in itself", async () => {
    const ip = "192.0.2.12";
    expect([await call("c.own", ip, "webhook"), await call("c.own", ip, "webhook")]).toEqual(["ok", "ok"]);
  });

  it("keep refused calls out of the action log, so that a flood does not fill it", async () => {
    const ip = "192.0.2.13";
    expect([await call("e.write", ip), await call("e.write", ip)]).toEqual(["ok", "rate_limited"]);
    const { rows } = await pool.query("SELECT ok FROM dstack.action_log WHERE ip = $1", [ip]);
    expect(rows).toEqual([{ ok: true }]);
  });

  it("are cleaned up after a day", async () => {
    await pool.query("DELETE FROM dstack.rate_limits");
    await call("c.own", "192.0.2.14");
    await pool.query(
      "INSERT INTO dstack.rate_limits (key, calls, created_at) VALUES ('old', 1, now() - interval '25 hours')",
    );
    await runtime.runPromise(applyRetention(retention));
    const { rows } = await pool.query("SELECT key FROM dstack.rate_limits");
    expect(rows).toEqual([{ key: "c.own address:192.0.2.14" }]);
  });

  // Last, because it takes the table away.
  it("let calls through when they cannot be counted", async () => {
    await pool.query("DROP TABLE dstack.rate_limits");
    expect(await call("c.own", "192.0.2.15")).toBe("ok");
  });

  it("must make sense", () => {
    for (const wrong of [
      { calls: 0, seconds: 60 },
      { calls: 1.5, seconds: 60 },
      { calls: 1, seconds: 86_401 },
    ]) {
      const define = () =>
        defineAction({ ...action, name: "x", http: "GET /x", output: Done, handler, rateLimit: wrong });
      expect(define).toThrow(/x: a rate limit is/);
    }
  });
});
