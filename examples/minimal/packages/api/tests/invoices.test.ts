import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actions } from "../src/actions/index.js";
import { runAction } from "../src/core/runner.js";
import { createDb, createPool } from "../src/db/client.js";
import { migrate } from "../src/db/migrate.js";
import { auditLog, idempotencyKeys, invoices, recordChanges } from "../src/db/schema.js";

const databaseUrl = process.env.DATABASE_URL ?? "postgres://dstack:dstack@127.0.0.1:5432/dstack_test";

describe("invoices.approve", () => {
  const pool = createPool(databaseUrl);
  const db = createDb(pool);

  beforeAll(async () => {
    await migrate(databaseUrl);
    await db.delete(recordChanges);
    await db.delete(auditLog);
    await db.delete(idempotencyKeys);
    await db.delete(invoices);
    await db.insert(invoices).values({
      id: "inv_1",
      status: "open",
      amountCents: 4200,
      approvedBy: null,
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("approves an invoice and writes audit plus change rows", async () => {
    const result = await runAction(
      db,
      actions,
      "invoices.approve",
      { invoiceId: "inv_1" },
      { actorId: "user_1", requestId: "req_1", idempotencyKey: "approve-inv-1" },
    );
    expect(result).toEqual({
      ok: true,
      value: { invoiceId: "inv_1", status: "approved", approvedBy: "user_1" },
    });

    const invoice = await db.select().from(invoices).where(eq(invoices.id, "inv_1"));
    expect(invoice[0]?.status).toBe("approved");

    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "invoices.approve"));
    expect(audits.length).toBeGreaterThan(0);

    const changes = await db.select().from(recordChanges).where(eq(recordChanges.recordId, "inv_1"));
    expect(changes[0]?.op).toBe("update");
  });

  it("replays the same idempotency key without a second write", async () => {
    const first = await runAction(
      db,
      actions,
      "invoices.approve",
      { invoiceId: "inv_1" },
      { actorId: "user_1", requestId: "req_2", idempotencyKey: "approve-inv-1" },
    );
    const second = await runAction(
      db,
      actions,
      "invoices.approve",
      { invoiceId: "inv_1" },
      { actorId: "user_1", requestId: "req_3", idempotencyKey: "approve-inv-1" },
    );
    expect(second).toEqual(first);
  });
});
