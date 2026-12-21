import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type ActionDef, actionRegistry, defineAction, failure, type WriteSpec } from "../../src/core/action.js";
import { ok } from "../../src/core/result.js";
import { runAction } from "../../src/core/runner.js";
import { sensitive } from "../../src/core/sensitive.js";
import { actionStep, AppActions, defineWorkflow, workflowsLayer } from "../../src/core/workflow.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import {
  auditLog,
  domainEvents,
  idempotencyKeys,
  permissionGrants,
  recordChanges,
} from "../../src/db/platform-schema.js";
import { temporaryDatabase } from "../support/database.js";

const items = pgTable("items", { id: text("id").primaryKey(), amount: integer("amount").notNull() });
const Input = Schema.Struct({
  id: Schema.String,
  amount: Schema.optionalKey(Schema.Finite),
  secret: Schema.optionalKey(Schema.String),
});
const Output = Schema.Struct({ amount: Schema.Finite });
const vault = sensitive(pgTable("vault", { id: text("id").primaryKey(), secret: text("secret").notNull() }), [
  "secret",
]);
const Positive = Schema.Struct({ amount: Schema.Finite.check(Schema.isGreaterThan(0)) });

let handlerRuns = 0;

type SessionWrite = Extract<WriteSpec<typeof Input, typeof Output>, { auth: "session" }>;

const write = (name: string, handler: SessionWrite["handler"]) =>
  defineAction({
    name,
    kind: "write",
    auth: "session",
    permission: "items.write",
    description: name,
    input: Input,
    output: Output,
    events: ["items.changed"],
    redact: ["secret"],
    handler,
  });

const list: ActionDef[] = [
  defineAction({
    name: "items.publicAdd",
    kind: "write",
    auth: "public",
    description: "A write anyone can call.",
    input: Schema.Struct({ id: Schema.String }),
    output: Schema.Struct({ amount: Schema.Finite, receipt: Schema.String }),
    handler: function* (ctx, input) {
      handlerRuns += 1;
      const where = eq(items.id, input.id);
      const [row] = yield* ctx.db.select().from(items).where(where).for("update");
      if (!row) return yield* failure("not_found", "no such item");
      yield* ctx.db
        .update(items)
        .set({ amount: row.amount + 1 })
        .where(where);
      return { amount: row.amount + 1, receipt: `receipt-${handlerRuns}` };
    },
  }),
  defineAction({
    name: "vault.put",
    kind: "write",
    auth: "session",
    permission: "items.write",
    description: "Stores a secret and returns a token once.",
    input: Schema.Struct({ id: Schema.String, secret: Schema.String }),
    output: Schema.Struct({ id: Schema.String, token: Schema.String }),
    redact: ["secret", "token"],
    handler: function* (ctx, input) {
      yield* ctx.db.delete(vault).where(eq(vault.id, input.id));
      yield* ctx.db.insert(vault).values({ id: input.id, secret: input.secret });
      yield* ctx.db
        .update(vault)
        .set({ secret: `${input.secret}!` })
        .where(eq(vault.id, input.id));
      return { id: input.id, token: `token-for-${input.secret}` };
    },
  }),
  write("items.add", function* (ctx, input) {
    handlerRuns += 1;
    const where = eq(items.id, input.id);
    const [row] = yield* ctx.db.select().from(items).where(where).for("update");
    if (!row) return yield* failure("not_found", "no such item");
    const amount = row.amount + (input.amount ?? 1);
    yield* ctx.db.update(items).set({ amount }).where(where);
    ctx.emit("items.changed", { id: input.id });
    return { amount };
  }),
  write("items.writeThenFail", function* (ctx, input) {
    yield* ctx.db.update(items).set({ amount: 99 }).where(eq(items.id, input.id));
    return yield* failure("conflict", "changed my mind");
  }),
  write("items.throws", function* (ctx, input) {
    yield* ctx.db.update(items).set({ amount: 99 }).where(eq(items.id, input.id));
    return yield* Effect.die(new Error("secret detail"));
  }),
  write("items.replace", function* (ctx, input) {
    yield* ctx.db.delete(items).where(eq(items.id, input.id));
    yield* ctx.db.insert(items).values({ id: input.id, amount: 5 });
    return { amount: 5 };
  }),
  // oxlint-disable-next-line require-yield -- a handler is a generator even when it yields nothing
  write("items.undeclaredEvent", function* (ctx) {
    ctx.emit("items.other", {});
    return { amount: 1 };
  }),
  defineAction({
    name: "items.badOutput",
    kind: "read",
    auth: "public",
    description: "Returns the wrong shape.",
    input: Schema.Struct({}),
    output: Positive,
    // oxlint-disable-next-line require-yield -- a handler is a generator even when it yields nothing
    handler: function* () {
      return { amount: -1 };
    },
  }),
  defineAction({
    name: "items.sneakyRead",
    kind: "read",
    auth: "public",
    description: "Tries to write from a read.",
    input: Schema.Struct({}),
    output: Output,
    handler: function* (ctx) {
      const [row] = yield* ctx.db.select({ amount: sql<number>`nextval('items_seq')::int` }).from(items);
      return { amount: row?.amount ?? 0 };
    },
  }),
];
const actions = actionRegistry(list);

const connect = (pool: ReturnType<typeof createPool>) => drizzle({ client: pool });
const start = (url: string) => ManagedRuntime.make(Layer.merge(databaseLayer(url), WorkflowEngine.layerMemory));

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
  });
  beforeEach(async () => {
    handlerRuns = 0;
    await pool.query(
      "TRUNCATE items, vault, audit_log, record_changes, domain_events, idempotency_keys, permission_grants",
    );
    await db.insert(items).values([
      { id: "one", amount: 1 },
      { id: "two", amount: 2 },
    ]);
    await db
      .insert(permissionGrants)
      .values(["alice", "bob"].map((actorId) => ({ actorId, permission: "items.write" })));
  });
  afterAll(async () => {
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });

  const run = (name: string, input: unknown, key: string | null = "k", actorId: string | null = "alice") =>
    runtime.runPromise(runAction(actions, name, input, { actorId, requestId: "r", idempotencyKey: key }));
  const amountOf = async (id: string) => (await db.select().from(items).where(eq(items.id, id)))[0]?.amount;

  it("writes the change log, event and audit row with the change", async () => {
    expect(await run("items.add", { id: "one", secret: "hunter2" })).toEqual(ok({ amount: 2 }));
    const [change] = await db.select().from(recordChanges);
    expect(change).toMatchObject({
      tableName: "items",
      recordId: "one",
      op: "update",
      before: { id: "one", amount: 1 },
      after: { id: "one", amount: 2 },
    });
    expect(await db.select().from(domainEvents)).toMatchObject([{ name: "items.changed", payload: { id: "one" } }]);
    expect(await db.select().from(auditLog)).toMatchObject([
      { actorId: "alice", input: { id: "one", secret: "[redacted]" }, result: { ok: true } },
    ]);
  });

  it("keeps sensitive columns and redacted output out of the change log and stored response", async () => {
    await db.insert(vault).values({ id: "v", secret: "old-plain" });
    const first = await run("vault.put", { id: "v", secret: "hunter2" });
    expect(first).toEqual(ok({ id: "v", token: "token-for-hunter2" }));

    const changes = await db.select().from(recordChanges);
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
    const changes = await db.select({ op: recordChanges.op }).from(recordChanges);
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
    expect(await db.select().from(recordChanges)).toHaveLength(0);
    expect(await db.select().from(auditLog)).toMatchObject([{ action: name, result: { ok: false } }]);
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
    const audited = await db.select({ input: auditLog.input }).from(auditLog);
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
    expect(await db.select().from(auditLog).where(eq(auditLog.actorId, "mallory"))).toHaveLength(1);
    expect(handlerRuns).toBe(0);
  });

  it("uses server-issued grants instead of the table when they are given", async () => {
    const request = { actorId: "alice", requestId: "r", idempotencyKey: "k", grants: [] };
    expect(await runtime.runPromise(runAction(actions, "items.add", { id: "one" }, request))).toMatchObject({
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
});

const added: { readonly amount: number }[] = [];
const addInWorkflow = (name: string, permissions: string[]) =>
  defineWorkflow({
    name,
    input: Schema.Struct({ id: Schema.String }),
    key: (input) => input.id,
    permissions,
    handler: function* (input) {
      added.push(yield* actionStep({ name: "items.add", input: { id: input.id }, success: Output }));
    },
  });
const granted = addInWorkflow("add-granted", ["items.write"]);
const ungranted = addInWorkflow("add-ungranted", []);

describe("actionStep", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(
      "CREATE TABLE items (id text PRIMARY KEY, amount integer NOT NULL); INSERT INTO items VALUES ('one', 1)",
    );
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  const runtimeFor = () =>
    ManagedRuntime.make(
      workflowsLayer([granted, ungranted]).pipe(
        Layer.provideMerge(WorkflowEngine.layerMemory),
        Layer.provide(Layer.succeed(AppActions, actions)),
        Layer.provideMerge(databaseLayer(database.url)),
      ),
    );

  it("runs the action with the workflow's permissions and returns what it returned", async () => {
    const runtime = runtimeFor();
    await runtime.runPromise(granted.workflow.execute({ id: "one" }));
    expect(added).toEqual([{ amount: 2 }]);
    await runtime.dispose();
  });

  it("refuses an action the workflow was not granted", async () => {
    const runtime = runtimeFor();
    await expect(runtime.runPromise(ungranted.workflow.execute({ id: "one" }))).rejects.toThrow(/forbidden/);
    await runtime.dispose();
  });
});
