import { InMemorySpanExporter, type ReadableSpan } from "@opentelemetry/sdk-trace";
import { eq } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { startTracing } from "../../src/core/otel.js";
import { defineIntegration, method } from "../../src/core/ports.js";
import { ok } from "../../src/core/result.js";
import { runAction } from "../../src/core/runner.js";
import { span } from "../../src/core/trace.js";
import { createDb, createPool, type Database } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { actionLog } from "../../src/db/platform-schema.js";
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

const actions = actionRegistry([
  defineAction({
    name: "items.bump",
    kind: "write",
    auth: "public",
    description: "Adds one.",
    input: z.object({ id: z.string() }),
    output: z.object({ amount: z.number() }),
    handler: async (ctx, input) => {
      const [row] = await ctx.db.select().from(items).where(eq(items.id, input.id)).for("update");
      const amount = (row?.amount ?? 0) + 1;
      await ctx.db.update(items).set({ amount }).where(eq(items.id, input.id));
      return ok({ amount });
    },
  }),
]);

const vendor = defineIntegration("vendor", {
  ping: method({ deadline: 1000, key: (id: string) => `ping:${id}`, run: async (id) => ({ id }) }),
});

const children = (spans: ReadableSpan[], parent: ReadableSpan) =>
  spans.filter((candidate) => candidate.parentSpanContext?.spanId === parent.spanContext().spanId);

describe("tracing", () => {
  const exporter = new InMemorySpanExporter();
  let tracing: ReturnType<typeof startTracing>;
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let db: Database;

  beforeAll(async () => {
    tracing = startTracing({ exporter });
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    db = createDb(pool);
    await pool.query(
      "CREATE TABLE items (id text PRIMARY KEY, amount integer NOT NULL); INSERT INTO items VALUES ('a', 1)",
    );
    // dstack:multi-tenant
    await addOrg(pool, "org");
    await pool.query("ALTER TABLE items ADD COLUMN org_id text NOT NULL DEFAULT 'org'");
    // dstack:end multi-tenant
  });
  afterAll(async () => {
    await tracing.stop();
    await pool.end();
    await database.drop();
  });

  it("gives an action run one span, with its queries beneath it, and logs its trace id", async () => {
    exporter.reset();
    const request = {
      actorId: null,
      // dstack:multi-tenant
      orgId: "org",
      // dstack:end multi-tenant
      requestId: "r1",
      idempotencyKey: "k1",
      via: "http" as const,
    };
    expect(await runAction(db, actions, "items.bump", { id: "a" }, request)).toEqual(ok({ amount: 2 }));

    const spans = exporter.getFinishedSpans();
    const action = spans.find((candidate) => candidate.name === "action items.bump");
    expect(action?.attributes).toMatchObject({
      "dstack.action": "items.bump",
      "dstack.via": "http",
      "dstack.ok": true,
    });
    const queries = children(spans, action ?? spans[0]!).map((child) => String(child.attributes["db.query.text"]));
    expect(queries.some((query) => query.includes('update "items"'))).toBe(true);
    expect(queries.some((query) => query.includes("dstack") && query.includes("action_log"))).toBe(true);

    const [row] = await db.select({ traceId: actionLog.traceId }).from(actionLog).where(eq(actionLog.requestId, "r1"));
    expect(row?.traceId).toBe(action?.spanContext().traceId);
  });

  it("puts an integration call under the span that made it", async () => {
    exporter.reset();
    await span("step", {}, () => vendor.ping("x"));
    const spans = exporter.getFinishedSpans();
    const step = spans.find((candidate) => candidate.name === "step");
    expect(children(spans, step ?? spans[0]!).map((child) => child.name)).toEqual(["integration vendor.ping"]);
  });
});
