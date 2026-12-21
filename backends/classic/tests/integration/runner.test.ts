import { eq, sql } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type ActionDef,
  actionRegistry,
  defineAction,
  type Handler,
  type WriteContext,
} from "../../src/core/action.js";
import { err, ok } from "../../src/core/result.js";
import type { RunRequest } from "../../src/core/action.js";
import { declaredPermissions, syncAccess } from "../../src/core/access.js";
import { installErrorLog, reportError } from "../../src/core/errors.js";
import { applyRetention, recordHistory, scrubPersonalData } from "../../src/core/logs.js";
import { defineIntegration, method } from "../../src/core/ports.js";
import { runAction } from "../../src/core/runner.js";
import { sensitive } from "../../src/core/sensitive.js";
import { recordTableName } from "../../src/core/tracked-db.js";
// dstack:feature workflows
import { bindWorkflowEnqueuer } from "../../src/core/workflow.js";
// dstack:end workflows
import { createDb, createPool, type Database } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import {
  actionLog,
  changeLog,
  errorGroups,
  errorLog,
  eventLog,
  idempotencyKeys,
  type Via,
  // dstack:feature workflows
  workflowRuns,
  // dstack:end workflows
} from "../../src/db/platform-schema.js";
// dstack:multi-tenant
import { addOrg } from "../support/access.js";
// dstack:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const items = pgTable("items", {
  id: text("id").primaryKey(),
  amount: integer("amount").notNull(),
  // dstack:multi-tenant
  orgId: text("org_id").notNull().default("org"),
  // dstack:end multi-tenant
});
const Input = z.object({ id: z.string(), amount: z.number().optional(), secret: z.string().optional() });
const Output = z.object({ amount: z.number() });
const vault = sensitive(
  pgTable("vault", {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    // dstack:multi-tenant
    orgId: text("org_id").notNull().default("org"),
    // dstack:end multi-tenant
  }),
  ["secret"],
);

let handlerRuns = 0;

const write = (name: string, handler: Handler<WriteContext<string>, typeof Input, typeof Output>) =>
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
  write("vault.leaks", async (ctx, input) => {
    await ctx.db.insert(vault).values({ id: input.id, secret: `${input.secret ?? ""}-kept` });
    throw new Error(`could not keep ${input.secret ?? ""} as ${input.secret ?? ""}-kept`);
  }),
  write("items.writesLog", async (ctx) => {
    await ctx.db.insert(eventLog).values({ id: crypto.randomUUID(), createdAt: new Date(), name: "forged" });
    return ok({ amount: 1 });
  }),
  // dstack:feature workflows
  write("items.startsWorkflow", async (ctx) => {
    ctx.startWorkflow({ name: "w", key: () => "1" }, {});
    return ok({ amount: 1 });
  }),
  // dstack:end workflows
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
    name: "items.history",
    kind: "read",
    auth: "session",
    permission: "items.write",
    description: "An item's history.",
    input: z.object({ id: z.string() }),
    output: z.object({ ops: z.array(z.string()), actors: z.array(z.string().nullable()) }),
    handler: async (ctx, input) => {
      const history = await recordHistory(ctx.db, items, input.id);
      return ok({ ops: history.map((entry) => entry.op), actors: history.map((entry) => entry.actorId) });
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

/** Every call throws from the same line, so every error has the same fingerprint. */
const sameFailure = () => new Error("same failure");

const vendor = defineIntegration("vendor", {
  fail: method({
    deadline: 1000,
    key: (id: string) => `fail:${id}`,
    run: async () => {
      throw new Error("vendor is down");
    },
  }),
});

const request = (key: string | null, actorId: string | null, more: Partial<RunRequest>): RunRequest => ({
  actorId,
  // dstack:multi-tenant
  orgId: "org",
  // dstack:end multi-tenant
  requestId: "r",
  idempotencyKey: key,
  via: "http",
  ...more,
});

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
    installErrorLog(pool);
    // The action log links to real users.
    await pool.query(
      `INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
       SELECT id, id, id || '@example.com', true, now(), now() FROM unnest(ARRAY['alice', 'bob', 'mallory']) AS id`,
    );
    // dstack:multi-tenant
    await addOrg(pool, "org", ["alice", "bob", "mallory"]);
    for (const table of ["items", "vault"]) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN org_id text NOT NULL DEFAULT 'org'`);
    }
    // dstack:end multi-tenant
    await syncAccess(pool, {
      permissions: declaredPermissions(Object.values(actions)),
      roles: [{ name: "writer", description: "Writes items", permissions: ["items.write"] }],
    });
  });
  beforeEach(async () => {
    handlerRuns = 0;
    await pool.query(
      "TRUNCATE items, vault, dstack.error_log, dstack.action_log, dstack.change_log, dstack.event_log, dstack.workflow_runs, dstack.idempotency_keys, dstack.permission_grants, dstack.user_role",
    );
    await db.insert(items).values([
      { id: "one", amount: 1 },
      { id: "two", amount: 2 },
    ]);
    // Alice and Bob may write items through a role, as people do in an app.
    // dstack:multi-tenant
    await pool.query(
      `INSERT INTO dstack.user_role (org_id, user_id, role_id)
       SELECT 'org', id, (SELECT id FROM dstack.role WHERE name = 'writer') FROM unnest(ARRAY['alice', 'bob']) AS id`,
    );
    // dstack:end multi-tenant
    // dstack:single-tenant
    // await pool.query(
    //   `INSERT INTO dstack.user_role (user_id, role_id)
    //    SELECT id, (SELECT id FROM dstack.role WHERE name = 'writer') FROM unnest(ARRAY['alice', 'bob']) AS id`,
    // );
    // dstack:end single-tenant
  });
  afterAll(async () => {
    installErrorLog(undefined);
    await pool.end();
    await database.drop();
  });

  const run = (
    name: string,
    input: unknown,
    key: string | null = "k",
    actorId: string | null = "alice",
    more: Partial<RunRequest> = {},
  ) => runAction(db, actions, name, input, request(key, actorId, more));
  const amountOf = async (id: string) => (await db.select().from(items).where(eq(items.id, id)))[0]?.amount;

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

  it("does not audit rejected input", async () => {
    expect(await run("items.add", { amount: 1 })).toMatchObject({ error: { code: "invalid_input" } });
    expect(await run("items.add", { id: "one" }, null)).toMatchObject({ error: { code: "idempotency_required" } });
    expect(await db.select().from(actionLog)).toHaveLength(0);
    expect(handlerRuns).toBe(0);
  });

  it("also honours a permission given directly, for exceptions", async () => {
    // dstack:multi-tenant
    await pool.query(
      "INSERT INTO dstack.permission_grants (org_id, actor_id, permission) VALUES ('org', 'mallory', 'items.write')",
    );
    // dstack:end multi-tenant
    // dstack:single-tenant
    // await pool.query("INSERT INTO dstack.permission_grants (actor_id, permission) VALUES ('mallory', 'items.write')");
    // dstack:end single-tenant
    expect(await run("items.add", { id: "one" }, "k", "mallory")).toMatchObject({ ok: true });
  });

  it("uses server-issued grants instead of the table when they are given", async () => {
    expect(
      await runAction(db, actions, "items.add", { id: "one" }, request("k", "alice", { grants: [] })),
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

  // dstack:feature workflows
  it("rolls back when a workflow cannot be started", async () => {
    bindWorkflowEnqueuer(async () => {
      throw new Error("queue unavailable");
    });
    expect(await run("items.startsWorkflow", { id: "one" })).toMatchObject({ error: { code: "internal" } });
    expect(await db.select().from(idempotencyKeys)).toHaveLength(0);
    bindWorkflowEnqueuer(undefined);
  });
  // dstack:end workflows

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

  // dstack:feature workflows
  it("records the user a workflow run acts for", async () => {
    bindWorkflowEnqueuer(async () => {});
    expect(await run("items.startsWorkflow", { id: "one" })).toMatchObject({ ok: true });
    bindWorkflowEnqueuer(undefined);
    // dstack:multi-tenant
    expect(await db.select().from(workflowRuns)).toMatchObject([
      { runId: "w:org:1", workflow: "w", actorId: "alice", orgId: "org" },
    ]);
    // dstack:end multi-tenant
    // dstack:single-tenant
    // expect(await db.select().from(workflowRuns)).toMatchObject([{ runId: "w:1", workflow: "w", actorId: "alice" }]);
    // dstack:end single-tenant
  });
  // dstack:end workflows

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
    await expect(vendor.fail("x")).rejects.toThrow("vendor is down");
    expect(await db.select().from(errorLog)).toMatchObject([
      { source: "integration", sourceRef: "vendor.fail", message: "vendor is down" },
    ]);
  });

  it("refuses writes to dstack's own tables from an action", async () => {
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
    expect([recordTableName(items), recordTableName(eventLog)]).toEqual(["items", "dstack.event_log"]);
  });

  it("scrubs one person's data from the logs", async () => {
    await run("items.add", { id: "one", secret: "x" }, "a");
    await run("items.add", { id: "two" }, "b", "bob");
    await scrubPersonalData(db, { userId: "alice", records: [{ table: items, id: "one" }] });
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
    await pool.query("UPDATE dstack.action_log SET created_at = now() - interval '10 days'");
    await pool.query("UPDATE dstack.change_log SET created_at = now() - interval '10 days'");
    await run("items.add", { id: "two" }, "b");
    const days = {
      actionLogDays: 5,
      changeLogDays: 5,
      eventLogDays: 30,
      workflowRunsDays: 30,
      idempotencyKeysDays: 30,
      errorLogDays: 30,
    };
    expect(await applyRetention(db, days)).toBe(2);
    expect(await db.select({ action: actionLog.action }).from(actionLog)).toHaveLength(1);
    expect(await db.select().from(eventLog)).toHaveLength(2);
  });

  it("leaves cleanup to the instance that holds the lock", async () => {
    const other = await pool.connect();
    await other.query("SELECT pg_advisory_lock(hashtextextended('dstack_cleanup', 0))");
    const days = {
      actionLogDays: 0,
      changeLogDays: 0,
      eventLogDays: 0,
      workflowRunsDays: 0,
      idempotencyKeysDays: 0,
      errorLogDays: 0,
    };
    expect(await applyRetention(db, days)).toBeNull();
    await other.query("SELECT pg_advisory_unlock_all()");
    other.release();
  });
});
