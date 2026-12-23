import { eq, sql } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";
import { Layer, ManagedRuntime, Schema } from "effect";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// defect:feature workflows
import { Effect } from "effect";
import { startWorkflow } from "../../src/core/context.js";
import { appActions, defineWorkflow } from "../../src/core/workflow.js";
import { workflowEngineLayer } from "../../src/core/workflow-engine.js";
// defect:end workflows
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { Db, ReadDb } from "../../src/core/context.js";
import { guardOrganisations } from "../../src/core/org-guard.js";
import { runAction } from "../../src/core/runner.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { permission } from "../../src/db/platform-schema.js";
import { addOrg } from "../support/access.js";
import { temporaryDatabase } from "../support/database.js";

const memo = pgTable("memo", { id: text("id").primaryKey(), body: text("body"), orgId: text("org_id").notNull() });
const Bodies = Schema.Struct({ bodies: Schema.NullOr(Schema.String) });

// Table names in raw text get past `Db`. That is the mistake the second lock is for.
const actions = actionRegistry([
  defineAction({
    name: "memos.raw",
    kind: "read",
    http: "GET /memos/raw",
    access: "public",
    description: "x",
    input: Schema.Struct({}),
    output: Bodies,
    handler: function* () {
      const db = yield* ReadDb;
      const all = sql<string | null>`(select string_agg(body, ',' order by body) from memo)`;
      const [row] = yield* db.select({ all }).from(permission);
      return { bodies: row?.all ?? null };
    },
  }),
  defineAction({
    name: "memos.steal",
    kind: "write",
    http: "POST /memos/steal",
    access: "public",
    description: "Copies whatever raw SQL can read into a memo of the caller's own.",
    input: Schema.Struct({ id: Schema.String }),
    output: Bodies,
    handler: function* ({ id }) {
      const db = yield* Db;
      yield* db.insert(memo).values({ id, body: "new" });
      const all = sql`(select string_agg(body, ',' order by body) from memo)`;
      const [row] = yield* db.update(memo).set({ body: all }).where(eq(memo.id, id));
      return { bodies: row?.body ?? null };
    },
  }),
]);

/** What each organisation gets from a query that forgot about organisations. */
async function leaks(url: string) {
  const runtime = ManagedRuntime.make(Layer.merge(databaseLayer(url), WorkflowEngine.layerMemory));
  const run = async (name: string, orgId: string | null, input: object = {}) => {
    const request = { actorId: null, orgId, requestId: "r", idempotencyKey: crypto.randomUUID(), via: "http" } as const;
    const result = await runtime.runPromise(runAction(actions, name, input, request));
    return result.ok ? Schema.decodeUnknownSync(Bodies)(result.value).bodies : result.error.code;
  };
  const found = {
    a: await run("memos.raw", "a"),
    b: await run("memos.raw", "b"),
    none: await run("memos.raw", null),
    written: await run("memos.steal", "a", { id: "a2" }),
  };
  await runtime.dispose();
  return found;
}

const fill = async (url: string) => {
  await migrate(url);
  const pool = createPool(url);
  await addOrg(pool, "a");
  await addOrg(pool, "b");
  // The one table a call without an organisation may read, so that there is a query to run.
  await pool.query("INSERT INTO defect.permission VALUES ('any')");
  await pool.query("CREATE TABLE memo (id text PRIMARY KEY, body text, org_id text NOT NULL)");
  await pool.query("INSERT INTO memo VALUES ('a1', 'of a', 'a'), ('b1', 'of b', 'b')");
  return pool;
};

describe("the second lock between organisations", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = await fill(database.url);
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it("holds when a handler gets past Db, and starts again without harm", async () => {
    // Without it, raw SQL reads every organisation. That is what makes the rest of this test mean something.
    expect(await leaks(database.url)).toMatchObject({ a: "of a,of b", b: "of a,of b" });
    await pool.query("DELETE FROM memo WHERE id = 'a2'");

    expect(await guardOrganisations(pool)).toBe(true);
    expect(await guardOrganisations(pool)).toBe(true);
    expect(await leaks(database.url)).toEqual({ a: "of a", b: "of b", none: null, written: "new,of a" });
  });

  it("covers a table made later, from the next start", async () => {
    await pool.query("CREATE TABLE later (id text PRIMARY KEY, org_id text NOT NULL)");
    await guardOrganisations(pool);
    const { rows } = await pool.query(
      // The app has tables of its own too.
      "SELECT tablename FROM pg_policies WHERE policyname = 'defect_org' AND tablename IN ('later', 'memo') ORDER BY 1",
    );
    expect(rows).toEqual([{ tablename: "later" }, { tablename: "memo" }]);
  });

  it("does not limit the server itself", async () => {
    expect((await pool.query("SELECT id FROM memo WHERE id IN ('a1', 'b1')")).rows).toHaveLength(2);
  });
});

// defect:feature workflows
const ran = Promise.withResolvers<string>();
const recount = defineWorkflow({
  name: "recount",
  input: Schema.Struct({ id: Schema.String }),
  key: ({ id }) => id,
  handler: function* ({ id }) {
    yield* Effect.sync(() => ran.resolve(id));
  },
});
const starting = actionRegistry([
  defineAction({
    name: "memos.recount",
    kind: "write",
    http: "POST /memos/recount",
    access: "public",
    description: "x",
    input: Schema.Struct({ id: Schema.String }),
    output: Schema.Void,
    handler: ({ id }) => startWorkflow(recount, { id }),
  }),
]);

describe("the second lock and workflows", () => {
  // The engine saves the run on the action's own connection, so in the limited role.
  it("lets an action start one", async () => {
    const database = await temporaryDatabase();
    const pool = await fill(database.url);
    await guardOrganisations(pool);
    const runtime = ManagedRuntime.make(
      recount.layer.pipe(
        Layer.provideMerge(workflowEngineLayer({ secret: "s".repeat(32) })),
        Layer.provide(appActions(starting)),
        Layer.provideMerge(databaseLayer(database.url)),
      ),
    );
    const request = { actorId: null, orgId: "a", requestId: "r", idempotencyKey: "k", via: "http" } as const;
    expect(await runtime.runPromise(runAction(starting, "memos.recount", { id: "w1" }, request))).toMatchObject({
      ok: true,
    });
    expect(await ran.promise).toBe("w1");
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });
});
// defect:end workflows

describe("the second lock with an ordinary database user", () => {
  // Hosted databases give a user that is not a superuser. Some may create roles, and some may not.
  it.each([
    ["may create roles", "CREATEROLE", { a: "of a", b: "of b" }, true],
    ["may not", "NOCREATEROLE", { a: "of a,of b", b: "of a,of b" }, false],
  ])("works, or says it is off, when the user %s", async (_what, option, expected, on) => {
    const database = await temporaryDatabase();
    const name = `defect_user_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = createPool(database.url);
    await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD 'pw' ${option}`);
    await admin.query(`ALTER DATABASE ${new URL(database.url).pathname.slice(1)} OWNER TO ${name}`);
    // On a new server the role would not exist yet. Here other tests have made it, as a superuser.
    if (on) await admin.query(`GRANT defect_org TO ${name} WITH ADMIN OPTION`);
    const url = new URL(database.url);
    url.username = name;
    url.password = "pw";
    const pool = await fill(url.href);
    expect(await guardOrganisations(pool)).toBe(on);
    expect(await leaks(url.href)).toMatchObject(expected);
    await pool.end();
    await admin.end();
    await database.drop();
    const cluster = createPool(process.env.DATABASE_URL ?? "postgres://defect:defect@127.0.0.1:5432/defect");
    await cluster.query(`DROP ROLE ${name}`);
    await cluster.end();
  });
});
