import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool } from "../../src/db/client.js";
import { temporaryDatabase } from "../support/database.js";
import { startPaymentsProvider } from "../support/payments-provider.js";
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
    pool.query("INSERT INTO permission_grants VALUES ($1, 'invoices.approve')", [userId]);
  const approve = (invoiceId: string, user = alice, key = `approve-${invoiceId}`) =>
    post(`${server.url}/actions/invoices.approve`, { invoiceId }, {
      authorization: user.authorization,
      "idempotency-key": key,
    });
  const addInvoice = async () => {
    const id = `inv_${crypto.randomUUID()}`;
    await pool.query("INSERT INTO invoices VALUES ($1, 'open', 4200)", [id]);
    return id;
  };
  const statusOf = async (id: string) =>
    (await pool.query<{ status: string }>("SELECT status FROM invoices WHERE id = $1", [id])).rows[0]?.status;
  const paid = (id: string) => expect.poll(() => statusOf(id), { timeout: 20_000, interval: 50 }).toBe("paid");
  const stepsOf = async (id: string) =>
    (
      await pool.query<{ name: string }>(
        "SELECT function_name AS name FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id",
        [`invoice-payout:${id}`],
      )
    ).rows.map((row) => row.name);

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
    await paid(id);
    expect(provider.charges() - chargesBefore).toBe(1);
    expect(await stepsOf(id)).toEqual(["charge", "action:invoices.markPaid"]);
    const changes = await pool.query("SELECT 1 FROM record_changes WHERE record_id = $1", [id]);
    expect(changes.rowCount).toBe(2);
  });

  it("requires a session and the permission", async () => {
    const id = await addInvoice();
    const carol = await signUp(server.url);
    expect(await approve(id, { userId: "", authorization: "Bearer nope" })).toMatchObject({ status: 401 });
    expect(await approve(id, carol)).toMatchObject({ status: 403 });
    expect(await statusOf(id)).toBe("open");
  });

  it("accepts only one of two approvers", async () => {
    const id = await addInvoice();
    const answers = await Promise.all([approve(id, alice), approve(id, bob)]);
    expect(answers.map((answer) => answer.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
    await paid(id);
    expect(provider.charges() - chargesBefore).toBe(1);
  });

  it("charges once when the provider's response is lost", async () => {
    provider.script("lose-response", "lose-response");
    const id = await addInvoice();
    const requestsBefore = provider.requests();
    await approve(id);
    await paid(id);
    expect(provider.requests() - requestsBefore).toBe(3);
    expect(provider.charges() - chargesBefore).toBe(1);
  });

  it("finishes after a crash in the middle of the charge", async () => {
    provider.script("hold");
    const id = await addInvoice();
    await approve(id);
    await provider.nextRequest();
    server.signal("SIGKILL");
    await server.exited;
    expect(await statusOf(id)).toBe("approved");

    server = await boot();
    await paid(id);
    expect(provider.charges() - chargesBefore).toBe(1);
  });

  it("charges once when a second server starts during the charge, as in a rolling deploy", async () => {
    provider.script("hold");
    const id = await addInvoice();
    await approve(id);
    await provider.nextRequest();
    const second = await boot();
    await paid(id);
    expect(provider.charges() - chargesBefore).toBe(1);
    expect(await stepsOf(id)).toEqual(["charge", "action:invoices.markPaid"]);
    server.signal("SIGKILL");
    await server.exited;
    server = second;
  });

  it("finishes the request in progress on SIGTERM", async () => {
    const id = await addInvoice();
    const blocker = await pool.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT 1 FROM invoices WHERE id = $1 FOR UPDATE", [id]);

    const pending = approve(id);
    await expect
      .poll(async () => (await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'")).rowCount)
      .toBeGreaterThan(0);
    server.signal("SIGTERM");
    await expect.poll(() => server.output()).toContain("SIGTERM received");
    await blocker.query("COMMIT");
    blocker.release();

    expect(await pending).toMatchObject({ status: 200 });
    expect(await server.exited).toBe(0);

    server = await boot();
    await paid(id);
  });
});
