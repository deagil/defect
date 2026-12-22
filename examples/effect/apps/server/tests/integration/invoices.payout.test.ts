// The payout against a fake Payments service, in this process and with no HTTP. What needs a server of
// its own, such as a crash in the middle of a charge, is in invoices.test.ts.
import { Effect, Layer, ManagedRuntime } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accessRules } from "../../src/access/index.js";
import { actions } from "../../src/actions/index.js";
import { declaredPermissions, syncAccess } from "../../src/core/access.js";
import { installErrorLog } from "../../src/core/errors.js";
// dstack:feature email
import { Outbox } from "../../src/core/outbox.js";
// dstack:end email
import { attempt } from "../../src/core/ports.js";
import { runAction } from "../../src/core/runner.js";
import { appActions } from "../../src/core/workflow.js";
import { workflowEngineLayer } from "../../src/core/workflow-engine.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
// dstack:feature email
import { Email } from "../../src/integrations/email.js";
// dstack:end email
import { CardDeclined, Payments } from "../../src/integrations/payments.js";
import { Storage } from "../../src/integrations/storage.js";
import { ServicesLive } from "../../src/services/index.js";
import { WorkflowsLive } from "../../src/workflows/index.js";
import { grantPermission } from "../support/access.js";
import { temporaryDatabase } from "../support/database.js";
import { stepsOf } from "../support/payout-steps.js";
import { until } from "../support/until.js";

type Reply = "decline" | "lose-response" | "never-answer" | "hold";

/** A provider that honours idempotency keys. The money moves in every case but "decline". */
function fakeProvider() {
  const replies: Reply[] = [];
  const keys: string[] = [];
  const charges = new Map<string, string>();
  const refunds = new Map<string, string>();
  let arrived = Promise.withResolvers<undefined>();
  let released = Promise.withResolvers<undefined>();

  const layer = Payments.fake({
    charge: Effect.fnUntraced(function* (_invoice, { idempotencyKey }) {
      keys.push(idempotencyKey);
      const reply = replies.shift();
      if (reply === "decline") return yield* new CardDeclined({ reason: "insufficient funds" });
      const id = charges.get(idempotencyKey) ?? `ch_${charges.size + 1}`;
      charges.set(idempotencyKey, id);
      arrived.resolve(undefined);
      if (reply === "lose-response") return yield* attempt(() => Promise.reject(new Error("socket hang up")));
      if (reply === "never-answer") return yield* Effect.never;
      if (reply === "hold") yield* attempt(() => released.promise);
      return { id };
    }),
    refund: ({ chargeId }, { idempotencyKey }) =>
      Effect.sync(() => {
        refunds.set(idempotencyKey, chargeId);
        return { id: `re_${refunds.size}` };
      }),
  });
  return {
    layer,
    keys,
    charges,
    refunds,
    /** What to do with the next charges, in order. */
    script: (...next: Reply[]) => void replies.push(...next),
    chargeArrived: () => arrived.promise,
    release: () => {
      released.resolve(undefined);
    },
    reset: () => {
      for (const kept of [replies, keys]) kept.length = 0;
      for (const kept of [charges, refunds]) kept.clear();
      arrived = Promise.withResolvers<undefined>();
      released = Promise.withResolvers<undefined>();
    },
  };
}

const provider = fakeProvider();
const start = (url: string) =>
  ManagedRuntime.make(
    WorkflowsLive.pipe(
      Layer.provide(appActions(actions)),
      Layer.provideMerge(workflowEngineLayer({ secret: "payout-test-secret-that-is-long-enough" })),
      Layer.provide(Layer.merge(provider.layer, Storage.fake({}))),
      // dstack:feature email
      Layer.provide(Email.fake({})),
      Layer.provide(Outbox.layer("payout-test-secret", "http://localhost")),
      // dstack:end email
      Layer.provideMerge(ServicesLive),
      Layer.provideMerge(databaseLayer(url)),
    ),
  );

describe("paying an approved invoice", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let runtime: ReturnType<typeof start>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    installErrorLog(pool);
    await syncAccess(pool, { permissions: declaredPermissions(Object.values(actions), accessRules), roles: [] });
    await pool.query(
      `INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ('alice', 'Alice', 'alice@example.com', true, now(), now())`,
    );
    for (const permission of ["invoices.approve", "invoices.cancel"]) await grantPermission(pool, "alice", permission);
    runtime = start(database.url);
  }, 60_000);
  beforeEach(async () => {
    provider.reset();
    await pool.query("TRUNCATE dstack.error_log");
  });
  afterAll(async () => {
    await runtime.dispose();
    installErrorLog(undefined);
    await pool.end();
    await database.drop();
  });

  const act = async (name: string, invoiceId: string) => {
    const request = { actorId: "alice", requestId: "r", idempotencyKey: `${name}:${invoiceId}`, via: "http" as const };
    expect(await runtime.runPromise(runAction(actions, name, { invoiceId }, request))).toMatchObject({ ok: true });
  };
  const approveNew = async () => {
    const id = `inv_${crypto.randomUUID()}`;
    await pool.query("INSERT INTO invoices VALUES ($1, 'open', 4200)", [id]);
    await act("invoices.approve", id);
    return id;
  };
  const invoice = async (id: string) => {
    const { rows } = await pool.query<{ status: string; payment_note: string | null }>(
      "SELECT status, payment_note FROM invoices WHERE id = $1",
      [id],
    );
    return rows[0];
  };
  const settled = (id: string) =>
    until(async () => {
      const row = await invoice(id);
      return row?.status === "paid" || Boolean(row?.payment_note);
    });
  const errors = async () => {
    const { rows } = await pool.query<{ source: string; message: string }>(
      "SELECT source, message FROM dstack.error_log WHERE source = 'integration'",
    );
    return rows;
  };

  it("charges once, under a key made from the invoice, and records each step", async () => {
    const id = await approveNew();
    await settled(id);
    expect(await invoice(id)).toMatchObject({ status: "paid" });
    expect(provider.keys).toEqual([`invoice:${id}:charge`]);
    expect(await stepsOf(pool, id)).toEqual(["charge", "action:invoices.markPaid"]);
  });

  it("records a declined card at once, without trying it again", async () => {
    provider.script("decline");
    const id = await approveNew();
    await settled(id);
    expect(await invoice(id)).toEqual({ status: "payment_failed", payment_note: "Declined: insufficient funds" });
    expect([provider.keys.length, provider.charges.size]).toEqual([1, 0]);
    expect(await stepsOf(pool, id)).toEqual(["charge", "action:invoices.recordProblem"]);
    // A decline is the provider's answer, not an error of the app.
    expect((await pool.query("SELECT 1 FROM dstack.error_log")).rowCount).toBe(0);
  });

  it("refunds the charge if the invoice is cancelled while it is being taken", async () => {
    provider.script("hold");
    const id = await approveNew();
    await provider.chargeArrived();
    await act("invoices.cancel", id);
    provider.release();
    await settled(id);
    expect(await invoice(id)).toEqual({
      status: "cancelled",
      payment_note: `Charge ch_1 refunded as re_1: Invoice ${id} is cancelled, not approved`,
    });
    expect([...provider.refunds]).toEqual([["charge:ch_1:refund", "ch_1"]]);
  });

  describe("when the provider's response is lost twice", () => {
    let id = "";
    let reported: Awaited<ReturnType<typeof errors>> = [];
    let keys: string[] = [];
    let charges = 0;
    beforeAll(async () => {
      provider.reset();
      provider.script("lose-response", "lose-response");
      id = await approveNew();
      await settled(id);
      reported = await errors();
      keys = [...provider.keys];
      charges = provider.charges.size;
    }, 60_000);

    it("retries with the same key, so the provider charges once", () => {
      expect(keys).toEqual(Array.from({ length: 3 }, () => `invoice:${id}:charge`));
      expect(charges).toBe(1);
      expect(reported.map(({ message }) => message)).toEqual(["socket hang up", "socket hang up"]);
    });
  });

  describe("when the provider never answers", () => {
    let id = "";
    let reported: Awaited<ReturnType<typeof errors>> = [];
    let keys: string[] = [];
    beforeAll(async () => {
      provider.reset();
      provider.script("never-answer");
      id = await approveNew();
      await settled(id);
      reported = await errors();
      keys = [...provider.keys];
    }, 60_000);

    it("gives up on the request at its deadline, and tries again with the same key", async () => {
      expect(keys).toEqual([`invoice:${id}:charge`, `invoice:${id}:charge`]);
      expect(reported.map(({ message }) => message)).toEqual(["payments.charge did not answer in time"]);
      expect(await invoice(id)).toMatchObject({ status: "paid" });
    });
  });
});
