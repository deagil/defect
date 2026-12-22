import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool } from "../../src/db/client.js";
import { temporaryDatabase } from "../support/database.js";
import { startPaymentsProvider } from "../support/payments-provider.js";
import { stepsOf } from "../support/payout-steps.js";
import { until } from "../support/until.js";
import { bootServer, post, type RunningServer, signUp } from "../support/server.js";

describe("approving and paying an invoice", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let provider: Awaited<ReturnType<typeof startPaymentsProvider>>;
  let server: RunningServer;
  let alice: Awaited<ReturnType<typeof signUp>>;
  let bob: Awaited<ReturnType<typeof signUp>>;

  const boot = () => bootServer({ DATABASE_URL: database.url, PAYMENTS_URL: provider.url });
  const grant = (userId: string) =>
    pool.query("INSERT INTO dstack.permission_grants SELECT $1, unnest(ARRAY['invoices.approve', 'invoices.cancel'])", [
      userId,
    ]);
  const approve = (invoiceId: string, user = alice, key = `approve-${invoiceId}`) =>
    post(
      `${server.url}/actions/invoices.approve`,
      { invoiceId },
      {
        authorization: user.authorization,
        "idempotency-key": key,
      },
    );
  const addInvoice = async () => {
    const id = `inv_${crypto.randomUUID()}`;
    await pool.query("INSERT INTO invoices VALUES ($1, 'open', 4200)", [id]);
    return id;
  };
  const statusOf = async (id: string) =>
    (await pool.query<{ status: string }>("SELECT status FROM invoices WHERE id = $1", [id])).rows[0]?.status;
  const waitUntilPaid = (id: string) => until(async () => (await statusOf(id)) === "paid");
  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = createPool(database.url);
    provider = await startPaymentsProvider();
    server = await boot();
    alice = await signUp(server.url);
    bob = await signUp(server.url);
    await grant(alice.userId);
    await grant(bob.userId);
  }, 60_000);

  let chargesBefore = 0;
  beforeEach(() => {
    chargesBefore = provider.charges();
  });

  afterAll(async () => {
    server.signal("SIGKILL");
    await server.exited;
    await provider.stop();
    await pool.end();
    await database.drop();
  });

  it("charges once and records each step", async () => {
    const id = await addInvoice();
    expect(await approve(id)).toMatchObject({ status: 200, body: { value: { approvedBy: alice.userId } } });
    await waitUntilPaid(id);
    expect(provider.charges() - chargesBefore).toBe(1);
    expect(await stepsOf(pool, id)).toEqual(["charge", "action:invoices.markPaid"]);
    const changes = await pool.query("SELECT 1 FROM dstack.change_log WHERE record_id = $1", [id]);
    expect(changes.rowCount).toBe(2);
    // The payout step is logged as done for the approver, by the workflow.
    const logged = await pool.query<{ action: string; via: string; actor_id: string | null }>(
      `SELECT action, via, actor_id FROM dstack.action_log
        WHERE request_id IN (SELECT run_id FROM dstack.workflow_runs WHERE actor_id = $1) AND input->>'invoiceId' = $2`,
      [alice.userId, id],
    );
    expect(logged.rows).toEqual([{ action: "invoices.markPaid", via: "workflow", actor_id: alice.userId }]);
  });

  it("requires a session and the permission", async () => {
    const id = await addInvoice();
    const carol = await signUp(server.url);
    expect(await approve(id, { userId: "", email: "", authorization: "Bearer nope" })).toMatchObject({ status: 401 });
    // She may not see the invoice, so for her it does not exist.
    expect(await approve(id, carol)).toMatchObject({ status: 404 });
    expect(await statusOf(id)).toBe("open");
  });

  it("shows people their own invoices, and every one to those who approve them", async () => {
    const [id, other] = [await addInvoice(), await addInvoice()];
    const carol = await signUp(server.url);
    await pool.query("UPDATE invoices SET owner_id = $1 WHERE id = $2", [carol.userId, id]);
    const list = (user: typeof carol) =>
      post(`${server.url}/actions/invoices.list`, { limit: 200 }, { authorization: user.authorization });
    expect((await list(carol)).body).toEqual({
      ok: true,
      value: { invoices: [{ id, status: "open", amountCents: 4200 }] },
    });
    const all = JSON.stringify((await list(alice)).body);
    expect([all.includes(id), all.includes(other)]).toEqual([true, true]);
    expect(await approve(id, carol)).toMatchObject({ status: 403 });
  });

  it("accepts only one of two approvers", async () => {
    const id = await addInvoice();
    const answers = await Promise.all([approve(id, alice), approve(id, bob)]);
    expect(answers.map((answer) => answer.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
    const refused = answers.find((answer) => answer.status === 409);
    expect(refused?.body).toEqual({
      ok: false,
      error: {
        code: "InvoiceInWrongStatus",
        message: `Invoice ${id} is approved, not open`,
        details: { invoiceId: id, status: "approved" },
      },
    });
    await waitUntilPaid(id);
    expect(provider.charges() - chargesBefore).toBe(1);
  });

  const problemOf = async (id: string) => {
    const { rows } = await pool.query<{ status: string; payment_note: string | null }>(
      "SELECT status, payment_note FROM invoices WHERE id = $1",
      [id],
    );
    return rows[0];
  };

  it("records a declined card at once, without trying it again", async () => {
    provider.script("decline");
    const id = await addInvoice();
    const requests = provider.requests();
    await approve(id);
    await until(async () => (await statusOf(id)) !== "approved");
    expect(await problemOf(id)).toEqual({ status: "payment_failed", payment_note: "Declined: insufficient funds" });
    expect(provider.requests() - requests).toBe(1);
    expect(provider.charges() - chargesBefore).toBe(0);
    expect(await stepsOf(pool, id)).toEqual(["charge", "action:invoices.recordProblem"]);
    // A decline is the provider's answer, not an error of the app.
    const errors = await pool.query("SELECT 1 FROM dstack.error_log");
    expect(errors.rowCount).toBe(0);
  });

  it("refunds the charge if the invoice is cancelled while it is being taken", async () => {
    provider.script("hold");
    const id = await addInvoice();
    const refundsBefore = provider.refunds();
    await approve(id);
    await provider.nextRequest();
    const cancelled = await post(
      `${server.url}/actions/invoices.cancel`,
      { invoiceId: id },
      { authorization: alice.authorization, "idempotency-key": `cancel-${id}` },
    );
    expect(cancelled.status).toBe(200);
    provider.release();
    await until(async () => Boolean((await problemOf(id))?.payment_note));
    expect(await problemOf(id)).toEqual({
      status: "cancelled",
      payment_note: expect.stringMatching(/^Charge ch_\d+ refunded as re_\d+: Invoice .* is cancelled, not approved$/),
    });
    expect(provider.refunds() - refundsBefore).toBe(1);
  });

  describe("when the provider's response is lost twice", () => {
    let id = "";
    let charges = 0;
    let requests = 0;
    beforeAll(async () => {
      provider.script("lose-response", "lose-response");
      id = await addInvoice();
      charges = provider.charges();
      requests = provider.requests();
      await approve(id);
      await waitUntilPaid(id);
    }, 60_000);

    it("retries with the same key, so the provider charges once", () => {
      expect(provider.requests() - requests).toBe(3);
      expect(provider.charges() - charges).toBe(1);
    });
  });

  describe("when the server crashes in the middle of the charge", () => {
    let id = "";
    let charges = 0;
    let statusAfterCrash = "";
    beforeAll(async () => {
      provider.script("hold");
      id = await addInvoice();
      charges = provider.charges();
      await approve(id);
      await provider.nextRequest();
      server.signal("SIGKILL");
      await server.exited;
      statusAfterCrash = (await statusOf(id)) ?? "";
      server = await boot();
      await waitUntilPaid(id);
    }, 60_000);

    it("leaves the invoice approved but unpaid while no server is running", () => {
      expect(statusAfterCrash).toBe("approved");
    });

    it("pays it once another server starts", async () => {
      expect(await statusOf(id)).toBe("paid");
      expect(provider.charges() - charges).toBe(1);
    });
  });

  describe("when a new server replaces the old one during the charge, as in a rolling deploy", () => {
    let id = "";
    let charges = 0;
    let exitCode: number | string = "";
    beforeAll(async () => {
      provider.script("slow");
      id = await addInvoice();
      charges = provider.charges();
      await approve(id);
      await provider.nextRequest();
      const replacement = await boot();
      server.signal("SIGTERM");
      exitCode = await server.exited;
      server = replacement;
      await waitUntilPaid(id);
    }, 60_000);

    it("lets the old server stop cleanly", () => {
      expect(exitCode).toBe(0);
    });

    it("pays the invoice once, with every step recorded", async () => {
      expect(await statusOf(id)).toBe("paid");
      expect(provider.charges() - charges).toBe(1);
      expect(await stepsOf(pool, id)).toEqual(["charge", "action:invoices.markPaid"]);
    });
  });

  describe("when the server is stopped during a request", () => {
    let id = "";
    let answer: Awaited<ReturnType<typeof approve>> | undefined;
    let exitCode: number | string = "";
    beforeAll(async () => {
      id = await addInvoice();
      const blocker = await pool.connect();
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM invoices WHERE id = $1 FOR UPDATE", [id]);

      const pending = approve(id);
      await until(async () => {
        const waiting = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'");
        return (waiting.rowCount ?? 0) > 0;
      });
      server.signal("SIGTERM");
      await until(async () => server.output().includes("SIGTERM received"));
      await blocker.query("COMMIT");
      blocker.release();

      answer = await pending;
      exitCode = await server.exited;
      server = await boot();
      await waitUntilPaid(id);
    }, 60_000);

    it("answers the request in progress", () => {
      expect(answer).toMatchObject({ status: 200 });
    });

    it("exits cleanly, and a new server finishes the payout", async () => {
      expect(exitCode).toBe(0);
      expect(await statusOf(id)).toBe("paid");
    });
  });
});
