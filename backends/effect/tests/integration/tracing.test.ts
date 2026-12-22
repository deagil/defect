import { InMemorySpanExporter, type ReadableSpan } from "@opentelemetry/sdk-trace";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { Db } from "../../src/core/context.js";
import { tracingLayer } from "../../src/core/otel.js";
import { defineIntegration, method } from "../../src/core/ports.js";
import { ok } from "../../src/core/result.js";
import { runAction } from "../../src/core/runner.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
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
    http: "POST /items/bump",
    access: "public",
    description: "Adds one.",
    input: Schema.Struct({ id: Schema.String }),
    output: Schema.Struct({ amount: Schema.Finite }),
    handler: function* (input) {
      const db = yield* Db;
      const [row] = yield* db.select().from(items).where(eq(items.id, input.id)).for("update");
      const amount = (row?.amount ?? 0) + 1;
      yield* db.update(items).set({ amount }).where(eq(items.id, input.id));
      return { amount };
    },
  }),
]);

const vendor = defineIntegration("vendor", {
  ping: method({
    deadline: "1 second",
    key: (id: string) => `ping:${id}`,
    run: (id) => Effect.as(HttpClient.get("https://vendor.example/ping"), { id }),
  }),
});

/** The headers of the last request to the vendor, which answers without a network. */
let sent: Readonly<Record<string, string | undefined>> = {};
const vendorClient = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) => {
    sent = request.headers;
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("ok")));
  }),
);

const descendants = (spans: ReadableSpan[], parent: ReadableSpan): ReadableSpan[] => {
  const direct = spans.filter((candidate) => candidate.parentSpanContext?.spanId === parent.spanContext().spanId);
  return [...direct, ...direct.flatMap((child) => descendants(spans, child))];
};

const exporter = new InMemorySpanExporter();
// The memory engine stands in for workflows, which the runner needs when that feature is on.
const start = (url: string) =>
  ManagedRuntime.make(
    Layer.mergeAll(
      databaseLayer(url),
      WorkflowEngine.layerMemory,
      tracingLayer({ exporter }),
      vendor.layer.pipe(Layer.provide(vendorClient)),
    ),
  );

describe("tracing", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let runtime: ReturnType<typeof start>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(
      "CREATE TABLE items (id text PRIMARY KEY, amount integer NOT NULL); INSERT INTO items VALUES ('a', 1)",
    );
    // dstack:multi-tenant
    await addOrg(pool, "org");
    await pool.query("ALTER TABLE items ADD COLUMN org_id text NOT NULL DEFAULT 'org'");
    // dstack:end multi-tenant
    runtime = start(database.url);
  });
  afterAll(async () => {
    await runtime.dispose();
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
    expect(await runtime.runPromise(runAction(actions, "items.bump", { id: "a" }, request))).toEqual(ok({ amount: 2 }));

    const spans = exporter.getFinishedSpans();
    const action = spans.find((candidate) => candidate.name === "action items.bump");
    expect(action?.attributes).toMatchObject({
      "dstack.action": "items.bump",
      "dstack.via": "http",
      "dstack.ok": true,
    });
    const below = descendants(spans, action ?? spans[0]!);
    expect(below.map((span) => span.name)).toContain("items.bump");
    const sql = JSON.stringify(below.map((span) => span.attributes));
    expect(sql).toContain('update \\"items\\"');
    expect(sql).toContain("action_log");

    const [row] = await drizzle({ client: pool })
      .select({ traceId: actionLog.traceId })
      .from(actionLog)
      .where(eq(actionLog.requestId, "r1"));
    expect(row?.traceId).toBe(action?.spanContext().traceId);
  });

  it("puts an integration call under the span that made it, and passes the trace on to the vendor", async () => {
    exporter.reset();
    await runtime.runPromise(vendor.ping("x").pipe(Effect.withSpan("step")));
    const spans = exporter.getFinishedSpans();
    const step = spans.find((candidate) => candidate.name === "step");
    expect(descendants(spans, step ?? spans[0]!).map((child) => child.name)).toEqual([
      "integration vendor.ping",
      "GET",
    ]);
    const request = spans.find((candidate) => candidate.name === "GET")?.spanContext();
    expect(sent.traceparent).toBe(`00-${step?.spanContext().traceId}-${request?.spanId}-01`);
  });
});
