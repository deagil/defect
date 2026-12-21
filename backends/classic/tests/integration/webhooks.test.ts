import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { ok } from "../../src/core/result.js";
import { createDb, createPool } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { hmacVerifier } from "../../src/surfaces/webhook-source.js";
import { createWebhookApp } from "../../src/surfaces/webhooks.js";
// dstack:multi-tenant
import { addOrg } from "../support/access.js";
// dstack:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const SECRET = "webhook-secret";
let runs = 0;

const sign = (id: string, content: string) => createHmac("sha256", SECRET).update(`${id}.${content}`).digest("hex");

const actions = actionRegistry([
  defineAction({
    name: "payments.record",
    kind: "write",
    auth: "session",
    permission: "payments.record",
    description: "Record a payment.",
    input: z.object({ id: z.string() }),
    output: z.object({ actor: z.string() }),
    handler: async (ctx) => {
      runs += 1;
      return ok({ actor: ctx.actorId });
    },
  }),
]);

describe("webhooks", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let app: ReturnType<typeof createWebhookApp>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    // dstack:multi-tenant
    await addOrg(pool, "org");
    // dstack:end multi-tenant
    app = createWebhookApp({
      db: createDb(pool),
      actions,
      sources: {
        billing: {
          action: "payments.record",
          permissions: ["payments.record"],
          verify: hmacVerifier(() => SECRET),
          // dstack:multi-tenant
          orgId: () => "org",
          // dstack:end multi-tenant
        },
        unconfigured: {
          action: "payments.record",
          permissions: [],
          verify: hmacVerifier(() => undefined),
          // dstack:multi-tenant
          orgId: () => "org",
          // dstack:end multi-tenant
        },
      },
    });
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  const body = JSON.stringify({ id: "p1" });
  const deliver = (source: string, headers: Record<string, string>, content = body) =>
    app.request(`/webhooks/${source}`, { method: "POST", headers, body: content });

  it("runs the configured action once per signed delivery", async () => {
    const headers = { "x-delivery-id": "d1", "x-signature": sign("d1", body) };
    const first = await deliver("billing", headers);
    expect(await first.json()).toEqual({ ok: true, value: { actor: "webhook:billing" } });
    expect((await deliver("billing", headers)).status).toBe(200);
    expect(runs).toBe(1);
  });

  it.each([
    ["no signature", "billing", { "x-delivery-id": "d2" }],
    ["a wrong signature", "billing", { "x-delivery-id": "d2", "x-signature": "00".repeat(32) }],
    ["a signature for another delivery", "billing", { "x-delivery-id": "d2", "x-signature": sign("d1", body) }],
    ["a source without a secret", "unconfigured", { "x-delivery-id": "d2", "x-signature": sign("d2", body) }],
    ["an unknown source", "payments.record", { "x-delivery-id": "d2", "x-signature": sign("d2", body) }],
    ["an inherited property name", "constructor", { "x-delivery-id": "d2", "x-signature": sign("d2", body) }],
  ])("rejects %s", async (_case, source, headers) => {
    expect((await deliver(source, headers)).status).toBe(401);
  });

  it("rejects a tampered body", async () => {
    const headers = { "x-delivery-id": "d3", "x-signature": sign("d3", body) };
    expect((await deliver("billing", headers, JSON.stringify({ id: "p2" }))).status).toBe(401);
  });
});
