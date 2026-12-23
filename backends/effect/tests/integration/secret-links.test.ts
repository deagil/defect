import { eq } from "drizzle-orm";
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { Effect, Layer, Schema } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { createAuth } from "../../src/auth.js";
import { CurrentLink, Db } from "../../src/core/context.js";
import { linkHolder } from "../../src/core/links.js";
import { defineAccess, permission } from "../../src/core/record-access.js";
import { allExcept } from "../../src/core/rules.js";
import { runAction } from "../../src/core/runner.js";
import { newLink } from "../../src/core/secret-link.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { httpRoutes } from "../../src/surfaces/http.js";
// defect:multi-tenant
import { addOrg } from "../support/access.js";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const guest = pgTable("guest", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  reply: text("reply"),
  staffNote: text("staff_note"),
  linkHash: text("link_hash"),
  linkEndsAt: timestamp("link_ends_at", { withTimezone: true }),
  // defect:multi-tenant
  orgId: text("org_id").notNull(),
  // defect:end multi-tenant
});
const guestAccess = defineAccess(
  guest,
  {
    host: { who: permission("guests.manage"), view: allExcept("linkHash"), edit: "all" },
    invited: { who: linkHolder, view: ["name", "reply"], can: ["reply"] },
  },
  { unlisted: ["staffNote", "linkEndsAt"], link: { hash: "linkHash", expires: "linkEndsAt" } },
);

const Mine = Schema.Struct({ id: Schema.String, name: Schema.String, reply: Schema.NullOr(Schema.String) });
const actions = actionRegistry([
  defineAction({
    name: "guests.mine",
    kind: "read",
    http: "GET /invitation",
    access: guestAccess.byLink("view"),
    description: "Everything the link shows, whoever's it is.",
    input: Schema.Struct({}),
    output: Schema.Struct({ guests: Schema.Array(Schema.Unknown) }),
    handler: () => Effect.map(guestAccess.select(), (guests) => ({ guests })),
  }),
  defineAction({
    name: "guests.reply",
    kind: "write",
    http: "POST /invitation/reply",
    access: guestAccess.byLink("reply"),
    description: "x",
    input: Schema.Struct({ reply: Schema.String }),
    output: Mine,
    handler: function* ({ reply }) {
      const db = yield* Db;
      const link = yield* CurrentLink;
      yield* db.update(guest).set({ reply }).where(eq(guest.id, link.id));
      const [mine] = yield* guestAccess.select();
      return { id: link.id, name: mine?.name ?? "", reply: mine?.reply ?? null };
    },
  }),
  defineAction({
    name: "account.close",
    kind: "write",
    http: "DELETE /account",
    access: permission("account.close"),
    sessionOnly: true,
    description: "x",
    input: Schema.Struct({}),
    output: Schema.Void,
    handler: () => Effect.void,
  }),
]);

describe("secret links and signed-in only actions", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  const one = newLink();
  const ended = newLink();
  const elsewhere = newLink();

  const serve = () => {
    const options = {
      auth: createAuth(pool, "x".repeat(32), "http://localhost"),
      testAuth: true,
      actions,
      // defect:multi-tenant
      pool,
      // defect:end multi-tenant
    };
    const services = Layer.merge(databaseLayer(database.url), WorkflowEngine.layerMemory);
    return HttpRouter.toWebHandler(
      httpRoutes(options).pipe(Layer.provideMerge(services), Layer.provide(HttpServer.layerServices)),
      { disableLogger: true },
    );
  };
  let app: ReturnType<typeof serve>;
  const send = async (method: string, path: string, headers: Record<string, string>, body?: object) => {
    const response = await app.handler(
      new Request(`http://localhost/api/v1${path}`, {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    const answer = await response.text();
    const parsed: unknown = answer === "" ? null : JSON.parse(answer);
    return { status: response.status, body: parsed };
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(
      `INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ('owner', 'owner', 'owner@example.com', true, now(), now())`,
    );
    await pool.query("INSERT INTO defect.permission VALUES ('account.close')");
    await pool.query(
      "CREATE TABLE guest (id text PRIMARY KEY, name text NOT NULL, reply text, staff_note text, link_hash text UNIQUE, link_ends_at timestamptz)",
    );
    // defect:multi-tenant
    await pool.query("ALTER TABLE guest ADD COLUMN org_id text NOT NULL DEFAULT 'org'");
    await addOrg(pool, "org", ["owner"]);
    await addOrg(pool, "other");
    await pool.query(
      "INSERT INTO defect.permission_grants (org_id, actor_id, permission) VALUES ('org', 'owner', 'account.close')",
    );
    // defect:end multi-tenant
    // defect:single-tenant
    // await pool.query("INSERT INTO defect.permission_grants (actor_id, permission) VALUES ('owner', 'account.close')");
    // defect:end single-tenant
    app = serve();
  });
  beforeEach(async () => {
    await pool.query("TRUNCATE guest, defect.action_log, defect.idempotency_keys CASCADE");
    await pool.query(
      `INSERT INTO guest VALUES ('g1', 'Ann', NULL, 'difficult', $1, now() + interval '1 day'),
        ('g2', 'Bob', NULL, NULL, $2, now() - interval '1 minute'), ('g3', 'Cat', NULL, NULL, $3, NULL)`,
      [one.hash, ended.hash, elsewhere.hash],
    );
    // defect:multi-tenant
    await pool.query("UPDATE guest SET org_id = 'other' WHERE id = 'g3'");
    // defect:end multi-tenant
  });
  afterAll(async () => {
    await app.dispose();
    await pool.end();
    await database.drop();
  });

  it("shows the link's own record, with the fields its rule gives", async () => {
    const seen = (await send("GET", "/invitation", { "x-defect-link": one.secret })).body;
    expect(seen).toMatchObject({ guests: [{ id: "g1", name: "Ann", reply: null }] });
    expect(JSON.stringify(seen)).not.toMatch(/staffNote|linkHash|Bob|Cat/);
    expect((await send("GET", "/invitation", { "x-defect-link": elsewhere.secret })).body).toMatchObject({
      guests: [{ id: "g3" }],
    });
  });

  it("changes that record only, once, and logs which link it was", async () => {
    const headers = { "x-defect-link": one.secret, "idempotency-key": "k" };
    const answer = { status: 200, body: { id: "g1", name: "Ann", reply: "yes" } };
    expect(await send("POST", "/invitation/reply", headers, { reply: "yes" })).toEqual(answer);
    expect(await send("POST", "/invitation/reply", headers, { reply: "yes" })).toEqual(answer);
    // Another person's link with the same key is another call.
    const other = { "x-defect-link": elsewhere.secret, "idempotency-key": "k" };
    expect(await send("POST", "/invitation/reply", other, { reply: "no" })).toMatchObject({ body: { id: "g3" } });
    const { rows } = await pool.query("SELECT actor_id, via_ref FROM defect.action_log ORDER BY created_at");
    expect(rows).toEqual([
      { actor_id: null, via_ref: "link:guest:g1" },
      { actor_id: null, via_ref: "link:guest:g3" },
    ]);
    expect(JSON.stringify((await pool.query("SELECT * FROM defect.action_log")).rows)).not.toContain(one.secret);
  });

  it("stops someone who keeps guessing", async () => {
    const guesser = { "x-defect-link": newLink().secret, "x-forwarded-for": "192.0.2.1" };
    expect(await send("GET", "/invitation", guesser)).toMatchObject({ status: 404 });
    await pool.query("UPDATE defect.rate_limits SET calls = 1000000 WHERE key = '* address:192.0.2.1'");
    expect(await send("GET", "/invitation", guesser)).toMatchObject({ status: 429 });
  });

  it.each([
    ["none", () => ({})],
    ["a made-up one", () => ({ "x-defect-link": newLink().secret })],
    ["the hash instead of the secret", () => ({ "x-defect-link": one.hash })],
    ["one that has ended", () => ({ "x-defect-link": ended.secret })],
    ["a sign-in instead", () => ({ "x-defect-actor": "owner" })],
  ])("refuses a link that is %s", async (_what, headers) => {
    expect(await send("GET", "/invitation", headers())).toMatchObject({
      status: 404,
      body: { error: { code: "not_found", message: expect.stringMatching(/does not work/) } },
    });
  });

  it("stops the old link working when a new one is saved", async () => {
    await pool.query("UPDATE guest SET link_hash = $1 WHERE id = 'g1'", [newLink().hash]);
    expect(await send("GET", "/invitation", { "x-defect-link": one.secret })).toMatchObject({ status: 404 });
  });

  const closeAccount = (more: object) =>
    Effect.runPromise(
      runAction(
        actions,
        "account.close",
        {},
        {
          actorId: "owner",
          // defect:multi-tenant
          orgId: "org",
          // defect:end multi-tenant
          requestId: "r",
          idempotencyKey: "k2",
          via: "mcp",
          ...more,
        },
      ).pipe(Effect.provide(Layer.merge(databaseLayer(database.url), WorkflowEngine.layerMemory))),
    );

  it("keeps a signed-in only action from tokens and workflows", async () => {
    expect(await send("DELETE", "/account", { "x-defect-actor": "owner", "idempotency-key": "k" })).toMatchObject({
      status: 204,
    });
    const refused = { ok: false, error: { code: "forbidden" } };
    expect(await closeAccount({ credential: "token" })).toMatchObject(refused);
    expect(await closeAccount({ via: "workflow", grants: ["account.close"] })).toMatchObject(refused);
    expect(await closeAccount({ credential: "session" })).toMatchObject({ ok: true });
  });

  it("refuses half a link, and a signed-in only action for people who are not", () => {
    const rules = { invited: { who: linkHolder, view: "all" } } as const;
    expect(() => defineAccess(guest, rules)).toThrow(/need each other/);
    expect(() => guestAccess.byLink("view")).not.toThrow();
    const common = {
      kind: "read",
      http: "GET /x",
      description: "x",
      input: Schema.Struct({}),
      output: Schema.Void,
    } as const;
    expect(() =>
      defineAction({ ...common, name: "a", access: "public", sessionOnly: true, handler: () => Effect.void }),
    ).toThrow(/sessionOnly needs someone signed in/);
    // @ts-expect-error There is no link here to ask about.
    defineAction({ ...common, name: "b", access: "public", handler: () => Effect.asVoid(CurrentLink) });
  });
});
