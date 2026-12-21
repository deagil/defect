import { eq, sql } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { type ActionDef, actionRegistry, defineAction, type WriteSpec } from "../../src/core/action.js";
import { err, ok } from "../../src/core/result.js";
import { runAction } from "../../src/core/runner.js";
import { sensitive } from "../../src/core/sensitive.js";
import { bindWorkflowEnqueuer, defineWorkflow, type WorkflowRequest } from "../../src/core/workflow.js";
import { createDb, createPool, type Database } from "../../src/db/client.js";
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
const Input = z.object({ id: z.string(), amount: z.number().optional(), secret: z.string().optional() });
const Output = z.object({ amount: z.number() });
const vault = sensitive(pgTable("vault", { id: text("id").primaryKey(), secret: text("secret").notNull() }), [
  "secret",
]);

let handlerRuns = 0;

const itemWorkflow = defineWorkflow({
  name: "item-workflow",
  input: z.object({ id: z.string() }),
  key: (input) => input.id,
  handler: async () => {},
});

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
  write("items.add", async (ctx, input) => {
    handlerRuns += 1;
    const where = eq(items.id, input.id);
    const [row] = await ctx.db.select().from(items).where(where).for("update");
    if (!row) return err("not_found", "no such item");
    const amount = row.amount + (input.amount ?? 1);
    await ctx.db.update(items).set({ amount }).where(where);
    ctx.emit("items.changed", { id: input.id });
    return ok({ amount });
  }),
  write("items.writeThenFail", async (ctx, input) => {
    await ctx.db.update(items).set({ amount: 99 }).where(eq(items.id, input.id));
    return err("conflict", "changed my mind");
  }),
  write("items.throws", async (ctx, input) => {
    await ctx.db.update(items).set({ amount: 99 }).where(eq(items.id, input.id));
    throw new Error("secret detail");
  }),
  write("items.replace", async (ctx, input) => {
    await ctx.db.delete(items).where(eq(items.id, input.id));
    await ctx.db.insert(items).values({ id: input.id, amount: 5 });
    return ok({ amount: 5 });
  }),
  write("items.undeclaredEvent", async (ctx) => {
    ctx.emit("items.other", {});
    return ok({ amount: 1 });
  }),
  write("items.startsWorkflow", async (ctx, input) => {
    ctx.startWorkflow(itemWorkflow, { id: input.id });
    return ok({ amount: 1 });
  }),
  defineAction({
    name: "items.publicAdd",
    kind: "write",
    auth: "public",
    description: "A write anyone can call.",
    input: z.object({ id: z.string() }),
    output: z.object({ amount: z.number(), receipt: z.string() }),
    handler: async (ctx, input) => {
      handlerRuns += 1;
      const where = eq(items.id, input.id);
      const [row] = await ctx.db.select().from(items).where(where).for("update");
      if (!row) return err("not_found", "no such item");
      await ctx.db
        .update(items)
        .set({ amount: row.amount + 1 })
        .where(where);
      return ok({ amount: row.amount + 1, receipt: `receipt-${handlerRuns}` });
    },
  }),
  defineAction({
    name: "vault.put",
    kind: "write",
    auth: "session",
    permission: "items.write",
    description: "Stores a secret and returns a token once.",
    input: z.object({ id: z.string(), secret: z.string() }),
    output: z.object({ id: z.string(), token: z.string() }),
    redact: ["secret", "token"],
    handler: async (ctx, input) => {
      await ctx.db.delete(vault).where(eq(vault.id, input.id));
      await ctx.db.insert(vault).values({ id: input.id, secret: input.secret });
      await ctx.db
        .update(vault)
        .set({ secret: `${input.secret}!` })
        .where(eq(vault.id, input.id));
      return ok({ id: input.id, token: `token-for-${input.secret}` });
    },
  }),
  defineAction({
    name: "items.badOutput",
    kind: "read",
    auth: "public",
    description: "Returns the wrong shape.",
    input: z.object({}),
    output: z.object({ amount: z.number().positive() }),
    handler: async () => ok({ amount: -1 }),
  }),
  defineAction({
    name: "items.sneakyRead",
    kind: "read",
    auth: "public",
    description: "Tries to write from a read.",
    input: z.object({}),
    output: Output,
    handler: async (ctx) => {
      const [row] = await ctx.db.select({ amount: sql<number>`nextval('items_seq')::int` }).from(items);
      return ok({ amount: row?.amount ?? 0 });
    },
  }),
];
const actions = actionRegistry(list);

describe("runAction", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let db: Database;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    db = createDb(pool);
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
    await pool.end();
    await database.drop();
  });

  const run = (name: string, input: unknown, key: string | null = "k", actorId: string | null = "alice") =>
    runAction(db, actions, name, input, { actorId, requestId: "r", idempotencyKey: key });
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

  it("does not audit rejected input", async () => {
    expect(await run("items.add", { amount: 1 })).toMatchObject({ error: { code: "invalid_input" } });
    expect(await run("items.add", { id: "one" }, null)).toMatchObject({ error: { code: "idempotency_required" } });
    expect(await db.select().from(auditLog)).toHaveLength(0);
    expect(handlerRuns).toBe(0);
  });

  it("uses server-issued grants instead of the table when they are given", async () => {
    const request = { actorId: "alice", requestId: "r", idempotencyKey: "k", grants: [] };
    expect(await runAction(db, actions, "items.add", { id: "one" }, request)).toMatchObject({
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

  it("starts a workflow with a run id built from its key, after the action's writes", async () => {
    const started: WorkflowRequest[] = [];
    bindWorkflowEnqueuer(async (_client, request) => {
      started.push(request);
    });
    expect(await run("items.startsWorkflow", { id: "one" })).toMatchObject({ ok: true });
    expect(started).toEqual([{ name: "item-workflow", id: "item-workflow:one", input: { id: "one" } }]);
    bindWorkflowEnqueuer(undefined);
  });

  it("rolls back when a workflow cannot be started", async () => {
    bindWorkflowEnqueuer(async () => {
      throw new Error("queue unavailable");
    });
    expect(await run("items.startsWorkflow", { id: "one" })).toMatchObject({ error: { code: "internal" } });
    expect(await db.select().from(idempotencyKeys)).toHaveLength(0);
    bindWorkflowEnqueuer(undefined);
  });
});
