import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import { FetchHttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { actionRegistry, defineAction, type RunRequest } from "../../src/core/action.js";
import { CurrentActor, Db, emit, ReadDb } from "../../src/core/context.js";
import { Conflict, httpStatus, NotFound } from "../../src/core/failures.js";
import { permission } from "../../src/core/record-access.js";
import { ok } from "../../src/core/result.js";
import { declaredPermissions, syncAccess } from "../../src/core/access.js";
import { installErrorLog, reportError } from "../../src/core/errors.js";
import { applyRetention, recordHistory, scrubPersonalData } from "../../src/core/logs.js";
import { attempt, defineIntegration, method } from "../../src/core/ports.js";
import { runAction } from "../../src/core/runner.js";
import { sensitive } from "../../src/core/sensitive.js";
import { JsonLogs } from "../../src/core/trace.js";
import { recordTableName } from "../../src/core/tracked-db.js";
// defect:feature workflows
import { Fiber } from "effect";
import { TestClock } from "effect/testing";
// defect:multi-tenant
import { orgIds } from "../../src/core/workflow.js";
// defect:end multi-tenant
import { actionStep, appActions, defineWorkflow, step, StepFault } from "../../src/core/workflow.js";
// defect:end workflows
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import {
  actionLog,
  changeLog,
  errorGroups,
  errorLog,
  eventLog,
  idempotencyKeys,
  type Via,
} from "../../src/db/platform-schema.js";
// defect:multi-tenant
import { addOrg } from "../support/access.js";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const items = pgTable("items", {
  id: text("id").primaryKey(),
  amount: integer("amount").notNull(),
  // defect:multi-tenant
  orgId: text("org_id").notNull().default("org"),
  // defect:end multi-tenant
});
const Input = Schema.Struct({
  id: Schema.String,
  amount: Schema.optionalKey(Schema.Finite),
  secret: Schema.optionalKey(Schema.String),
});
const Output = Schema.Struct({ amount: Schema.Finite });
const vault = sensitive(
  pgTable("vault", {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    // defect:multi-tenant
    orgId: text("org_id").notNull().default("org"),
    // defect:end multi-tenant
  }),
  ["secret"],
);
const Positive = Schema.Struct({ amount: Schema.Finite.check(Schema.isGreaterThan(0)) });

let handlerRuns = 0;

const Writing = {
  kind: "write",
  access: permission("items.write"),
  input: Input,
  output: Output,
  errors: [Conflict, NotFound],
  events: ["items.changed"],
  redact: ["secret"],
} as const;

/** An error of the app's own, with a field that must not reach the log. */
class TooMany extends Schema.TaggedError<TooMany, { readonly brand: unique symbol }>()(
  "TooMany",
  { message: Schema.String, limit: Schema.Finite, secret: Schema.String },
  { httpApiStatus: 422 },
) {}

/** A service of the app's own. Its layer is built once, and its methods work inside each call's transaction. */
class Limits extends Context.Service<
  Limits,
  { readonly check: (amount: number, secret: string) => Effect.Effect<void, TooMany> }
>()("test/Limits") {
  static readonly layer = Layer.succeed(Limits, {
    check: (amount, secret) =>
      amount > 10 ? Effect.fail(new TooMany({ message: "At most 10", limit: 10, secret })) : Effect.void,
  });
}

const actions = actionRegistry([
  defineAction({
    name: "items.publicAdd",
    kind: "write",
    http: "POST /items/publicadd",
    access: "public",
    description: "A write anyone can call.",
    input: Schema.Struct({ id: Schema.String }),
    output: Schema.Struct({ amount: Schema.Finite, receipt: Schema.String }),
    errors: [NotFound],
    handler: function* (input) {
      const db = yield* Db;
      handlerRuns += 1;
      const where = eq(items.id, input.id);
      const [row] = yield* db.select().from(items).where(where).for("update");
      if (!row) return yield* new NotFound({ message: "no such item" });
      yield* db
        .update(items)
        .set({ amount: row.amount + 1 })
        .where(where);
      return { amount: row.amount + 1, receipt: `receipt-${handlerRuns}` };
    },
  }),
  defineAction({
    name: "vault.put",
    kind: "write",
    http: "POST /vault/put",
    access: permission("items.write"),
    description: "Stores a secret and returns a token once.",
    input: Schema.Struct({ id: Schema.String, secret: Schema.String }),
    output: Schema.Struct({ id: Schema.String, token: Schema.String }),
    redact: ["secret", "token"],
    handler: function* (input) {
      const db = yield* Db;
      yield* db.delete(vault).where(eq(vault.id, input.id));
      yield* db.insert(vault).values({ id: input.id, secret: input.secret });
      yield* db
        .update(vault)
        .set({ secret: `${input.secret}!` })
        .where(eq(vault.id, input.id));
      return { id: input.id, token: `token-for-${input.secret}` };
    },
  }),
  defineAction({
    ...Writing,
    name: "items.add",
    http: "POST /items/add",
    description: "items.add",
    handler: function* (input) {
      const db = yield* Db;
      handlerRuns += 1;
      const where = eq(items.id, input.id);
      const [row] = yield* db.select().from(items).where(where).for("update");
      if (!row) return yield* new NotFound({ message: "no such item" });
      const amount = row.amount + (input.amount ?? 1);
      yield* db.update(items).set({ amount }).where(where);
      yield* emit("items.changed", { id: input.id });
      return { amount };
    },
  }),
  defineAction({
    ...Writing,
    name: "items.writeThenFail",
    http: "POST /items/writethenfail",
    description: "items.writeThenFail",
    handler: function* (input) {
      const db = yield* Db;
      yield* db.update(items).set({ amount: 99 }).where(eq(items.id, input.id));
      return yield* new Conflict({ message: "changed my mind" });
    },
  }),
  defineAction({
    ...Writing,
    name: "items.throws",
    http: "POST /items/throws",
    description: "items.throws",
    handler: function* (input) {
      const db = yield* Db;
      yield* db.update(items).set({ amount: 99 }).where(eq(items.id, input.id));
      return yield* Effect.die(new Error("secret detail"));
    },
  }),
  defineAction({
    ...Writing,
    name: "items.replace",
    http: "POST /items/replace",
    description: "items.replace",
    handler: function* (input) {
      const db = yield* Db;
      yield* db.delete(items).where(eq(items.id, input.id));
      yield* db.insert(items).values({ id: input.id, amount: 5 });
      return { amount: 5 };
    },
  }),
  defineAction({
    ...Writing,
    name: "vault.leaks",
    http: "POST /vault/leaks",
    description: "vault.leaks",
    handler: function* (input) {
      const db = yield* Db;
      yield* db.insert(vault).values({ id: input.id, secret: `${input.secret ?? ""}-kept` });
      return yield* Effect.die(new Error(`could not keep ${input.secret ?? ""} as ${input.secret ?? ""}-kept`));
    },
  }),
  defineAction({
    ...Writing,
    name: "items.writesLog",
    http: "POST /items/writeslog",
    description: "items.writesLog",
    handler: function* () {
      const db = yield* Db;
      yield* db.insert(eventLog).values({ id: crypto.randomUUID(), createdAt: new Date(), name: "forged" });
      return { amount: 1 };
    },
  }),
  defineAction({
    ...Writing,
    name: "items.undeclaredEvent",
    http: "POST /items/undeclaredevent",
    description: "items.undeclaredEvent",
    handler: () => emit("items.other", {}).pipe(Effect.as({ amount: 1 })),
  }),
  defineAction({
    ...Writing,
    name: "items.limited",
    http: "POST /items/limited",
    description: "Uses a service, and an error with a status and fields of its own.",
    errors: [TooMany],
    handler: function* (input) {
      const db = yield* Db;
      const limits = yield* Limits;
      const actor = yield* CurrentActor;
      const amount = input.amount ?? 1;
      yield* db.update(items).set({ amount }).where(eq(items.id, input.id));
      yield* limits.check(amount, `${actor.id}'s ${input.secret ?? ""}`);
      return { amount };
    },
  }),
  defineAction({
    name: "items.history",
    kind: "read",
    http: "GET /items/history",
    access: permission("items.write"),
    description: "An item's history.",
    input: Schema.Struct({ id: Schema.String }),
    output: Schema.Struct({ ops: Schema.Array(Schema.String), actors: Schema.Array(Schema.NullOr(Schema.String)) }),
    handler: function* (input) {
      const history = yield* recordHistory(items, input.id);
      return { ops: history.map((entry) => entry.op), actors: history.map((entry) => entry.actorId) };
    },
  }),
  defineAction({
    name: "items.logs",
    kind: "read",
    http: "GET /items/logs",
    access: "public",
    description: "Logs a line of its own.",
    input: Schema.Struct({}),
    output: Schema.Void,
    handler: () => Effect.log("looking").pipe(Effect.annotateLogs("shelf", 3)),
  }),
  defineAction({
    name: "items.badOutput",
    kind: "read",
    http: "GET /items/badoutput",
    access: "public",
    description: "Returns the wrong shape.",
    input: Schema.Struct({}),
    output: Positive,
    handler: () => Effect.succeed({ amount: -1 }),
  }),
  defineAction({
    name: "items.sneakyRead",
    kind: "read",
    http: "GET /items/sneakyread",
    access: "public",
    description: "Tries to write from a read.",
    input: Schema.Struct({}),
    output: Output,
    handler: function* () {
      const db = yield* ReadDb;
      const [row] = yield* db.select({ amount: sql<number>`nextval('items_seq')::int` }).from(items);
      return { amount: row?.amount ?? 0 };
    },
  }),
]);

/** Every call throws from the same line, so every error has the same fingerprint. */
const sameFailure = () => new Error("same failure");

/** The error comes from inside Effect's HTTP client, so its first line is the same for every vendor. */
const outage = Effect.suspend(() =>
  HttpClientResponse.filterStatusOk(
    HttpClientResponse.fromWeb(HttpClientRequest.get("https://vendor.example"), new Response(null, { status: 503 })),
  ),
);

const vendor = defineIntegration("vendor", {
  fail: method({
    deadline: "1 second",
    key: (id: string) => `fail:${id}`,
    run: () => attempt(() => Promise.reject(new Error("vendor is down"))),
  }),
  charge: method({ deadline: "1 second", key: (id: string) => `charge:${id}`, run: () => outage }),
  refund: method({ deadline: "1 second", key: (id: string) => `refund:${id}`, run: () => outage }),
});

const connect = (pool: ReturnType<typeof createPool>) => drizzle({ client: pool });
const start = (url: string) =>
  ManagedRuntime.make(
    Layer.mergeAll(
      databaseLayer(url),
      WorkflowEngine.layerMemory,
      Limits.layer,
      vendor.layer.pipe(Layer.provide(FetchHttpClient.layer)),
    ),
  );

const request = (key: string | null, actorId: string | null, more: Partial<RunRequest>): RunRequest => ({
  actorId,
  // defect:multi-tenant
  orgId: "org",
  // defect:end multi-tenant
  requestId: "r",
  idempotencyKey: key,
  via: "http",
  ...more,
});

describe("runAction", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let db: ReturnType<typeof connect>;
  let runtime: ReturnType<typeof start>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    db = connect(pool);
    runtime = start(database.url);
    await pool.query(
      "CREATE TABLE items (id text PRIMARY KEY, amount integer NOT NULL); CREATE SEQUENCE items_seq; CREATE TABLE vault (id text PRIMARY KEY, secret text NOT NULL)",
    );
    await addUsers(pool);
    // defect:multi-tenant
    await addOrg(pool, "org", ["alice", "bob", "mallory"]);
    for (const table of ["items", "vault"]) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN org_id text NOT NULL DEFAULT 'org'`);
    }
    // defect:end multi-tenant
    await syncAccess(pool, {
      permissions: declaredPermissions(Object.values(actions)),
      roles: [{ name: "writer", description: "Writes items", permissions: ["items.write"] }],
    });
    installErrorLog(pool);
  });
  beforeEach(async () => {
    handlerRuns = 0;
    await pool.query(
      "TRUNCATE items, vault, defect.error_log, defect.action_log, defect.change_log, defect.event_log, defect.workflow_runs, defect.idempotency_keys, defect.permission_grants, defect.user_role",
    );
    await db.insert(items).values([
      { id: "one", amount: 1 },
      { id: "two", amount: 2 },
    ]);
    // Alice and Bob may write items through a role, as people do in an app.
    // defect:multi-tenant
    await pool.query(
      `INSERT INTO defect.user_role (org_id, user_id, role_id)
       SELECT 'org', id, (SELECT id FROM defect.role WHERE name = 'writer') FROM unnest(ARRAY['alice', 'bob']) AS id`,
    );
    // defect:end multi-tenant
    // defect:single-tenant
    // await pool.query(
    //   `INSERT INTO defect.user_role (user_id, role_id)
    //    SELECT id, (SELECT id FROM defect.role WHERE name = 'writer') FROM unnest(ARRAY['alice', 'bob']) AS id`,
    // );
    // defect:end single-tenant
  });
  afterAll(async () => {
    installErrorLog(undefined);
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });

  const run = (
    name: string,
    input: unknown,
    key: string | null = "k",
    actorId: string | null = "alice",
    more: Partial<RunRequest> = {},
  ) => runtime.runPromise(runAction(actions, name, input, request(key, actorId, more)));
  const amountOf = async (id: string) => (await db.select().from(items).where(eq(items.id, id)))[0]?.amount;

  it("puts the action and the request id on every line a handler logs", async () => {
    const written = vi.spyOn(process.stdout, "write");
    await runtime.runPromise(
      runAction(actions, "items.logs", {}, request(null, null, { requestId: "req-7" })).pipe(Effect.provide(JsonLogs)),
    );
    const entries = written.mock.calls.map(([line]): unknown => JSON.parse(String(line)));
    written.mockRestore();
    expect(entries).toContainEqual(
      expect.objectContaining({ message: "looking", action: "items.logs", requestId: "req-7", shelf: 3 }),
    );
  });

  it("writes the change log, event and audit row with the change", async () => {
    expect(await run("items.add", { id: "one", secret: "hunter2" })).toEqual(ok({ amount: 2 }));
    const [change] = await db.select().from(changeLog);
    expect(change).toMatchObject({
      recordTable: "items",
      recordId: "one",
      op: "update",
      before: { id: "one", amount: 1 },
      after: { id: "one", amount: 2 },
    });
    expect(await db.select().from(eventLog)).toMatchObject([{ name: "items.changed", payload: { id: "one" } }]);
    expect(await db.select().from(actionLog)).toMatchObject([
      { actorId: "alice", input: { id: "one", secret: "[redacted]" }, result: { ok: true }, ok: true, errorCode: null },
    ]);
  });

  it("keeps sensitive columns and redacted output out of the change log and stored response", async () => {
    await db.insert(vault).values({ id: "v", secret: "old-plain" });
    const first = await run("vault.put", { id: "v", secret: "hunter2" });
    expect(first).toEqual(ok({ id: "v", token: "token-for-hunter2" }));

    const changes = await db.select().from(changeLog);
    expect(changes.map((change) => change.op).toSorted()).toEqual(["delete", "insert", "update"]);
    const rows = changes.flatMap((change) => [change.before, change.after]).filter((row) => row !== null);
    expect(rows).toHaveLength(4);
    expect(rows).toEqual(Array.from({ length: 4 }, () => expect.objectContaining({ secret: "[redacted]" })));
    const [stored] = await db.select().from(idempotencyKeys);
    expect(stored?.response).toEqual({ id: "v", token: "[redacted]" });
    expect(JSON.stringify([changes, stored])).not.toMatch(/hunter2|old-plain/);

    // A replay returns the stored, redacted response.
    expect(await run("vault.put", { id: "v", secret: "hunter2" })).toEqual(ok({ id: "v", token: "[redacted]" }));
    // The handler still got real rows back.
    expect((await db.select().from(vault))[0]?.secret).toBe("hunter2!");
  });
  it("logs inserts and deletes", async () => {
    await run("items.replace", { id: "one" });
    const changes = await db.select({ op: changeLog.op }).from(changeLog);
    expect(changes.map((change) => change.op).toSorted()).toEqual(["delete", "insert"]);
  });

  it.each([
    ["items.writeThenFail", "conflict"],
    ["items.throws", "internal"],
  ])("%s rolls back and records the failure", async (name, code) => {
    const result = await run(name, { id: "one" });
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toContain("secret detail");
    expect(await amountOf("one")).toBe(1);
    expect(await db.select().from(changeLog)).toHaveLength(0);
    expect(await db.select().from(actionLog)).toMatchObject([{ action: name, result: { ok: false } }]);
  });

  it("rolls back and logs once when a handler fails with an error of its own", async () => {
    const result = await run("items.limited", { id: "one", amount: 11, secret: "hunter2" });
    const error = { code: "TooMany", message: "At most 10", details: { limit: 10, secret: "alice's hunter2" } };
    expect(result).toEqual({ ok: false, error });
    expect(httpStatus(result, actions["items.limited"]?.errors)).toBe(422);
    expect(await amountOf("one")).toBe(1);
    expect(await db.select().from(changeLog)).toHaveLength(0);
    expect(await db.select().from(errorLog)).toHaveLength(0);
    const logged = { ...error, details: { limit: 10, secret: "[redacted]" } };
    expect(await db.select().from(actionLog)).toMatchObject([
      { action: "items.limited", ok: false, errorCode: "TooMany", result: { ok: false, error: logged } },
    ]);
  });

  it("replays a stored result without running again", async () => {
    const first = await run("items.add", { id: "one" });
    expect(await run("items.add", { id: "one" })).toEqual(first);
    expect(handlerRuns).toBe(1);
  });

  it("replays a retry that adds a field the action does not know", async () => {
    const first = await run("items.add", { id: "one" });
    expect(await run("items.add", { id: "one", extra: "ignored" })).toEqual(first);
    expect(handlerRuns).toBe(1);
  });

  it("keeps fields the action does not know out of the audit log", async () => {
    await run("items.add", { id: "one", extra: "leak" });
    await run("items.add", { id: "one", extra: "leak" }, "k2", "mallory");
    const audited = await db.select({ input: actionLog.input }).from(actionLog);
    expect(audited).toHaveLength(2);
    expect(JSON.stringify(audited)).not.toContain("leak");
  });

  it("keeps each actor's keys apart", async () => {
    await run("items.add", { id: "one" }, "same", "alice");
    expect(await run("items.add", { id: "two" }, "same", "bob")).toEqual(ok({ amount: 3 }));
  });

  it("never replays a stored response to an anonymous caller", async () => {
    expect(await run("items.publicAdd", { id: "one" }, "shared", null)).toEqual(
      ok({ amount: 2, receipt: "receipt-1" }),
    );
    expect(await run("items.publicAdd", { id: "one" }, "shared", null)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(handlerRuns).toBe(1);
    expect(await amountOf("one")).toBe(2);
  });

  it("rejects a key reused with different input", async () => {
    await run("items.add", { id: "one" });
    expect(await run("items.add", { id: "two" })).toMatchObject({ error: { code: "conflict" } });
    expect(await amountOf("two")).toBe(2);
  });

  it("runs once when the same key arrives many times at once", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => run("items.add", { id: "one" })));
    expect(results).toEqual(Array.from({ length: 12 }, () => ok({ amount: 2 })));
    expect(handlerRuns).toBe(1);
  });

  it("does not store a failure, so the same key can be retried", async () => {
    await run("items.add", { id: "three" });
    await db.insert(items).values({ id: "three", amount: 3 });
    expect(await run("items.add", { id: "three" })).toEqual(ok({ amount: 4 }));
  });

  it("refuses an actor without the permission, and records the attempt", async () => {
    expect(await run("items.add", { id: "one" }, "k", "mallory")).toMatchObject({ error: { code: "forbidden" } });
    expect(await db.select().from(actionLog).where(eq(actionLog.actorId, "mallory"))).toHaveLength(1);
    expect(handlerRuns).toBe(0);
  });

  it("also honours a permission given directly, for exceptions", async () => {
    // defect:multi-tenant
    await pool.query(
      "INSERT INTO defect.permission_grants (org_id, actor_id, permission) VALUES ('org', 'mallory', 'items.write')",
    );
    // defect:end multi-tenant
    // defect:single-tenant
    // await pool.query("INSERT INTO defect.permission_grants (actor_id, permission) VALUES ('mallory', 'items.write')");
    // defect:end single-tenant
    expect(await run("items.add", { id: "one" }, "k", "mallory")).toMatchObject({ ok: true });
  });

  it("uses server-issued grants instead of the table when they are given", async () => {
    expect(
      await runtime.runPromise(runAction(actions, "items.add", { id: "one" }, request("k", "alice", { grants: [] }))),
    ).toMatchObject({
      error: { code: "forbidden" },
    });
  });

  it.each([
    ["items.add", null, "alice", "idempotency_required"],
    ["items.add", "k", null, "unauthenticated"],
    ["constructor", "k", "alice", "not_found"],
    ["items.badOutput", null, null, "internal"],
    ["items.sneakyRead", null, null, "internal"],
    ["items.undeclaredEvent", "k", "alice", "internal"],
  ])("%s with key %s as %s gives %s", async (name, key, actorId, code) => {
    expect(await run(name, { id: "one" }, key, actorId)).toMatchObject({ ok: false, error: { code } });
    expect(await amountOf("one")).toBe(1);
  });

  const surfaces: [Via, Partial<RunRequest>, string | null][] = [
    ["http", { client: "web /items", ip: "203.0.113.9" }, "alice"],
    ["mcp", { client: "claude-code" }, "alice"],
    ["webhook", { viaRef: "payments:evt_1", grants: ["items.write"] }, null],
    ["workflow", { viaRef: "w:1", grants: ["items.write"], onBehalfOf: "bob" }, "bob"],
    ["schedule", { viaRef: "maintenance:2026-12-21", grants: ["items.write"] }, null],
  ];
  it.each(surfaces)(
    "logs how a call arrived over %s, who it was for and how long it took",
    async (via, more, actor) => {
      expect(await run("items.add", { id: "one" }, "k", "alice", { via, ...more })).toMatchObject({ ok: true });
      expect(await run("items.writeThenFail", { id: "one" }, "k2", "alice", { via, ...more })).toMatchObject({
        ok: false,
      });
      const rows = await db.select().from(actionLog).orderBy(actionLog.createdAt);
      expect(rows).toMatchObject([
        { via, actorId: actor, ok: true, errorCode: null, viaRef: more.viaRef ?? null },
        { via, actorId: actor, ok: false, errorCode: "conflict" },
      ]);
      for (const row of rows) expect(row.durationMs).toBeGreaterThanOrEqual(0);
      expect(rows[0]?.client).toBe(more.client ?? null);
    },
  );

  it("records an unexpected error after the rollback, with redacted and sensitive values scrubbed", async () => {
    expect(await run("vault.leaks", { id: "v", secret: "hunter22" })).toMatchObject({ error: { code: "internal" } });
    expect(await db.select().from(vault)).toHaveLength(0);
    const rows = await db.select().from(errorLog);
    expect(rows).toMatchObject([{ source: "action", sourceRef: "vault.leaks", requestId: "r", errorType: "Error" }]);
    expect(rows[0]?.message).toBe("could not keep [redacted] as [redacted]");
    expect(JSON.stringify(rows)).not.toContain("hunter22");
  });

  it("groups repeats of one error into one row of the view", async () => {
    for (let batch = 0; batch < 10; batch += 1) {
      await Promise.all(Array.from({ length: 100 }, () => reportError({ source: "process", error: sameFailure() })));
    }
    expect(await db.select().from(errorGroups)).toEqual([
      expect.objectContaining({ count: 1000, errorType: "Error", lastMessage: "same failure", source: "process" }),
    ]);
  });

  it("records a failing integration call", async () => {
    await expect(runtime.runPromise(vendor.fail("x"))).rejects.toMatchObject({ _tag: "PortFailure" });
    expect(await db.select().from(errorLog)).toMatchObject([
      { source: "integration", sourceRef: "vendor.fail", message: "vendor is down" },
    ]);
  });

  it("keeps the status of a vendor's reply, and groups its faults by method", async () => {
    for (const call of [vendor.charge("x"), vendor.charge("y"), vendor.refund("x")]) {
      await runtime.runPromise(Effect.flip(call));
    }
    const rows = await db.select().from(errorLog).orderBy(errorLog.createdAt);
    expect(rows).toMatchObject(Array.from({ length: 3 }, () => ({ context: { status: 503 } })));
    const groups = await db.select({ count: errorGroups.count }).from(errorGroups);
    expect(groups.map(({ count }) => count).toSorted((a, b) => a - b)).toEqual([1, 2]);
  });

  it("refuses writes to Defect's own tables from an action", async () => {
    expect(await run("items.writesLog", { id: "one" })).toMatchObject({ error: { code: "internal" } });
    expect(await db.select().from(eventLog)).toHaveLength(0);
  });

  it("numbers events in the order they were written", async () => {
    await run("items.add", { id: "one" }, "a");
    await run("items.add", { id: "two" }, "b");
    const events = await db
      .select({ seq: eventLog.seq, payload: eventLog.payload })
      .from(eventLog)
      .orderBy(eventLog.seq);
    expect(events.map((event) => event.payload)).toEqual([{ id: "one" }, { id: "two" }]);
    expect(events[1]?.seq).toBeGreaterThan(events[0]?.seq ?? Infinity);
  });

  it("reads a record's history through a read action", async () => {
    await run("items.add", { id: "one" }, "a");
    await run("items.replace", { id: "one" }, "b", "bob");
    const history = await run("items.history", { id: "one" }, null);
    if (!history.ok) throw new Error("history failed");
    // Newest first. The delete and insert came from one call, so they share a time.
    expect(history.value).toMatchObject({ actors: ["bob", "bob", "alice"] });
    expect(history.value).toHaveProperty("ops", expect.arrayContaining(["insert", "delete"]));
    expect(history.value).toHaveProperty("ops.2", "update");
  });

  it("names a table in the history as the change log does", () => {
    expect([recordTableName(items), recordTableName(eventLog)]).toEqual(["items", "defect.event_log"]);
  });

  it("scrubs one person's data from the logs", async () => {
    await run("items.add", { id: "one", secret: "x" }, "a");
    await run("items.add", { id: "two" }, "b", "bob");
    await runtime.runPromise(scrubPersonalData({ userId: "alice", records: [{ table: items, id: "one" }] }));
    const rows = await db.select().from(actionLog).orderBy(actionLog.createdAt);
    expect(rows).toMatchObject([
      { actorId: null, input: null, result: { ok: true }, ok: true },
      { actorId: "bob", input: { id: "two" } },
    ]);
    expect(await db.select({ after: changeLog.after }).from(changeLog).where(eq(changeLog.recordId, "one"))).toEqual([
      { after: null },
    ]);
  });

  it("deletes log rows older than the retention settings", async () => {
    await run("items.add", { id: "one" }, "a");
    await pool.query("UPDATE defect.action_log SET created_at = now() - interval '10 days'");
    await pool.query("UPDATE defect.change_log SET created_at = now() - interval '10 days'");
    await run("items.add", { id: "two" }, "b");
    const days = {
      actionLogDays: 5,
      changeLogDays: 5,
      eventLogDays: 30,
      workflowRunsDays: 30,
      idempotencyKeysDays: 30,
      errorLogDays: 30,
    };
    expect(await runtime.runPromise(applyRetention(days))).toBe(2);
    expect(await db.select({ action: actionLog.action }).from(actionLog)).toHaveLength(1);
    expect(await db.select().from(eventLog)).toHaveLength(2);
  });

  it("leaves cleanup to the instance that holds the lock", async () => {
    const other = await pool.connect();
    await other.query("SELECT pg_advisory_lock(hashtextextended('defect_cleanup', 0))");
    const days = {
      actionLogDays: 0,
      changeLogDays: 0,
      eventLogDays: 0,
      workflowRunsDays: 0,
      idempotencyKeysDays: 0,
      errorLogDays: 0,
    };
    expect(await runtime.runPromise(applyRetention(days))).toBeNull();
    await other.query("SELECT pg_advisory_unlock_all()");
    other.release();
  });
});

/** The action log links to real users. */
const addUsers = (pool: ReturnType<typeof createPool>) =>
  pool.query(
    `INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
     SELECT id, id, id || '@example.com', true, now(), now() FROM unnest(ARRAY['alice', 'bob', 'mallory']) AS id`,
  );

// defect:feature workflows
const returned: number[] = [];
const addInWorkflow = defineWorkflow({
  name: "add-in-workflow",
  input: Schema.Struct({ id: Schema.String }),
  key: ({ id }) => id,
  permissions: ["items.write"],
  handler: function* ({ id }) {
    const added: { readonly amount: number } = yield* actionStep({
      name: "items.add",
      input: { id },
      success: Output,
      // defect:multi-tenant
      orgId: "org",
      // defect:end multi-tenant
    }).pipe(Effect.orDie);
    returned.push(added.amount);
  },
});

// defect:multi-tenant
const listed: (string | undefined)[] = [];
const everyOrg = defineWorkflow({
  name: "every-org",
  input: Schema.Struct({ id: Schema.String }),
  key: ({ id }) => id,
  permissions: ["items.write"],
  handler: function* () {
    for (const orgId of yield* orgIds) {
      yield* actionStep({ name: "items.history", input: { id: "one" }, orgId }).pipe(Effect.orDie);
      listed.push(orgId);
    }
  },
});
// defect:end multi-tenant

let flakyAttempts = 0;
const flaky = defineWorkflow({
  name: "flaky",
  input: Schema.Struct({ id: Schema.String }),
  key: ({ id }) => id,
  handler: function* () {
    yield* step({
      name: "call-vendor",
      success: Schema.Finite,
      execute: Effect.suspend(() => {
        flakyAttempts += 1;
        return flakyAttempts === 1
          ? Effect.fail(new StepFault({ message: "first try fails" }))
          : Effect.succeed(flakyAttempts);
      }),
    }).pipe(Effect.orDie);
  },
});

// Two steps with one name, and two calls of one action, as in a loop over records.
const repeats: unknown[] = [];
const repeating = defineWorkflow({
  name: "repeating",
  input: Schema.Struct({ id: Schema.String }),
  key: ({ id }) => id,
  permissions: ["items.write"],
  handler: function* () {
    for (const id of ["first", "second", "missing"]) {
      const echoed = step({ name: "echo", success: Schema.String, execute: Effect.succeed(id) });
      repeats.push(yield* echoed.pipe(Effect.orDie));
      const added = actionStep({
        name: "items.add",
        input: { id },
        // defect:multi-tenant
        orgId: "org",
        // defect:end multi-tenant
      });
      repeats.push(
        yield* added.pipe(
          Effect.catchTag("ActionRefused", ({ code }) => Effect.succeed(code)),
          Effect.orDie,
        ),
      );
    }
  },
});

class Declined extends Schema.TaggedError<Declined, { readonly brand: unique symbol }>()("Declined", {
  reason: Schema.String,
}) {}
const attempts = { declined: 0, down: 0 };
const outcomes: string[] = [];
const failing = defineWorkflow({
  name: "failing",
  input: Schema.Struct({ id: Schema.String }),
  key: ({ id }) => id,
  handler: function* () {
    const declined = Effect.suspend(() => {
      attempts.declined += 1;
      return Effect.fail(new Declined({ reason: "no funds" }));
    });
    const down = Effect.suspend(() => {
      attempts.down += 1;
      return Effect.fail(new StepFault({ message: "vendor is down" }));
    });
    outcomes.push(
      yield* step({ name: "declined", success: Schema.String, failure: Declined, execute: declined }).pipe(
        Effect.catchTag("Declined", ({ reason }) => Effect.succeed(reason)),
        Effect.orDie,
      ),
      yield* step({ name: "down", success: Schema.String, execute: down }).pipe(
        Effect.catchTag("StepGaveUp", (gaveUp) => Effect.succeed(`${gaveUp.step} gave up: ${gaveUp.message}`)),
      ),
    );
  },
});

// Steps after others that take different times, as when several invoices are charged at once.
const charge = (id: string, name: string, wait: "1 millis" | "20 millis") =>
  Effect.gen(function* () {
    yield* step({ name: `check:${id}`, success: Schema.Void, execute: Effect.sleep(wait) });
    return yield* step({ name, success: Schema.String, execute: Effect.succeed(id) });
  }).pipe(Effect.orDie);
const parallel = (nameOf: (id: string) => string) =>
  defineWorkflow({
    name: "parallel",
    input: Schema.Struct({ id: Schema.String }),
    key: ({ id }) => id,
    handler: function* () {
      const charged = yield* Effect.all([charge("a", nameOf("a"), "20 millis"), charge("b", nameOf("b"), "1 millis")], {
        concurrency: "unbounded",
      });
      repeats.push(...charged);
    },
  });

describe("actionStep", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(
      "CREATE TABLE items (id text PRIMARY KEY, amount integer NOT NULL); INSERT INTO items VALUES ('one', 1), ('two', 2)",
    );
    await addUsers(pool);
    // defect:multi-tenant
    await addOrg(pool, "org", ["bob"]);
    await pool.query("ALTER TABLE items ADD COLUMN org_id text NOT NULL DEFAULT 'org'");
    // defect:end multi-tenant
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it("returns what the action returned, and grants the workflow's permissions", async () => {
    const layer = addInWorkflow.layer.pipe(
      Layer.provideMerge(WorkflowEngine.layerMemory),
      Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
      Layer.provideMerge(databaseLayer(database.url)),
    );
    const runtime = ManagedRuntime.make(layer);
    await runtime.runPromise(addInWorkflow.workflow.execute({ id: "one" }));
    expect(returned).toEqual([2]);
    await runtime.dispose();
  });

  it("runs each step of a loop, and lets the workflow act on a refusal", async () => {
    await pool.query("INSERT INTO items (id, amount) VALUES ('first', 1), ('second', 5)");
    const runtime = ManagedRuntime.make(
      repeating.layer.pipe(
        Layer.provideMerge(WorkflowEngine.layerMemory),
        Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
        Layer.provideMerge(databaseLayer(database.url)),
      ),
    );
    await runtime.runPromise(repeating.workflow.execute({ id: "r" }));
    expect(repeats).toEqual(["first", { amount: 2 }, "second", { amount: 6 }, "missing", "not_found"]);
    await runtime.dispose();
  });

  const runParallel = (nameOf: (id: string) => string) => {
    const workflow = parallel(nameOf);
    const layer = workflow.layer.pipe(
      Layer.provideMerge(WorkflowEngine.layerMemory),
      Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
      Layer.provide(databaseLayer(database.url)),
    );
    return Effect.runPromise(workflow.workflow.execute({ id: "p" }).pipe(Effect.provide(layer)));
  };

  it("refuses one name for steps in parallel, whose results a replay could swap", async () => {
    repeats.length = 0;
    await expect(runParallel(() => "charge")).rejects.toThrow(/both called "charge"/);
    await runParallel((id) => `charge:${id}`);
    expect(repeats).toEqual(["a", "b"]);
  });

  it("retries a fault until it gives up, and never retries a declared failure", async () => {
    // The retries take 15 seconds. The test clock passes them at once.
    const layer = failing.layer.pipe(
      Layer.provideMerge(WorkflowEngine.layerMemory),
      Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
      Layer.provide(databaseLayer(database.url)),
      Layer.provideMerge(TestClock.layer()),
    );
    const program = Effect.gen(function* () {
      const run = yield* Effect.forkChild(failing.workflow.execute({ id: "f" }));
      while (run.pollUnsafe() === undefined) {
        yield* TestClock.adjust("1 second");
        // Reporting the fault is real work, so give it a turn.
        yield* Effect.promise(() => new Promise((resolve) => void setImmediate(resolve)));
      }
      yield* Fiber.join(run);
    });
    await Effect.runPromise(program.pipe(Effect.provide(layer)));
    expect(outcomes).toEqual(["no funds", "down gave up: vendor is down"]);
    expect(attempts).toEqual({ declined: 1, down: 5 });
  });

  it("records a step that failed, then succeeds on the retry", async () => {
    installErrorLog(pool);
    const runtime = ManagedRuntime.make(
      flaky.layer.pipe(
        Layer.provideMerge(WorkflowEngine.layerMemory),
        Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
        Layer.provideMerge(databaseLayer(database.url)),
      ),
    );
    const runId = await runtime.runPromise(flaky.workflow.executionId({ id: "f" }));
    await runtime.runPromise(flaky.workflow.execute({ id: "f" }));
    const { rows } = await pool.query("SELECT source, source_ref, request_id, message FROM defect.error_log");
    expect(rows).toEqual([
      { source: "workflow_step", source_ref: `${runId}:call-vendor`, request_id: runId, message: "first try fails" },
    ]);
    installErrorLog(undefined);
    await runtime.dispose();
  });

  it("logs each step as acting for the user who started the run", async () => {
    const layer = addInWorkflow.layer.pipe(
      Layer.provideMerge(WorkflowEngine.layerMemory),
      Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
      Layer.provideMerge(databaseLayer(database.url)),
    );
    const runtime = ManagedRuntime.make(layer);
    const runId = await runtime.runPromise(addInWorkflow.workflow.executionId({ id: "two" }));
    // What the runner saves when an action starts the run.
    await pool.query(
      "INSERT INTO defect.workflow_runs (run_id, workflow, actor_id, created_at) VALUES ($1, 'add-in-workflow', 'bob', now())",
      [runId],
    );
    // defect:multi-tenant
    await pool.query("UPDATE defect.workflow_runs SET org_id = 'org'");
    // defect:end multi-tenant
    await runtime.runPromise(addInWorkflow.workflow.execute({ id: "two" }));
    const { rows } = await pool.query<{ via: string; actor_id: string; via_ref: string }>(
      "SELECT via, actor_id, via_ref FROM defect.action_log WHERE input->>'id' IN ('one', 'two') ORDER BY created_at",
    );
    expect(rows).toEqual([
      { via: "schedule", actor_id: null, via_ref: expect.any(String) },
      { via: "workflow", actor_id: "bob", via_ref: runId },
    ]);
    await runtime.dispose();
  });
  // defect:multi-tenant

  it("gives two organisations with one key a run each, and reaches every organisation when asked to", async () => {
    await addOrg(pool, "other");
    const runtime = ManagedRuntime.make(
      Layer.mergeAll(addInWorkflow.layer, everyOrg.layer).pipe(
        Layer.provideMerge(WorkflowEngine.layerMemory),
        Layer.provide(appActions(actions).pipe(Layer.provide(Limits.layer))),
        Layer.provideMerge(databaseLayer(database.url)),
      ),
    );
    const runs = await Promise.all(
      ["org", "other", "org"].map((orgId) => runtime.runPromise(addInWorkflow.start({ id: "nothing" }, orgId))),
    );
    expect(runs[0]).toBe(runs[2]);
    expect(runs[0]).not.toBe(runs[1]);
    await runtime.runPromise(everyOrg.workflow.execute({ id: "e" }));
    expect(listed).toEqual(["org", "other"]);
    await runtime.dispose();
  });
  // defect:end multi-tenant
});
// defect:end workflows
