import { desc, eq, sql } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { installErrorLog } from "../../src/core/errors.js";
import { Db, ReadDb } from "../../src/core/context.js";
import { memberOf, signedIn } from "../../src/core/links.js";
import { recordHistory } from "../../src/core/logs.js";
import { defineAccess, permission } from "../../src/core/record-access.js";
import { allExcept } from "../../src/core/rules.js";
import { runAction } from "../../src/core/runner.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { user } from "../../src/db/platform-schema.js";
// dstack:multi-tenant
import { addOrg } from "../support/access.js";
// dstack:end multi-tenant
import { compareAccess } from "../support/compare-access.js";
import { temporaryDatabase } from "../support/database.js";

// dstack:multi-tenant
const org = { orgId: text("org_id").notNull().default("org") };
// dstack:end multi-tenant
// dstack:single-tenant
// const org = {};
// dstack:end single-tenant

const firm = pgTable("firm", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  website: text("website"),
  status: text("status").notNull(),
  mrr: integer("mrr").notNull(),
  bankDetails: text("bank_details").notNull(),
  createdBy: text("created_by"),
  ...org,
});
const firmStaff = pgTable("firm_staff", {
  id: text("id").primaryKey(),
  personId: text("person_id").references(() => user.id),
  firmId: text("firm_id").references(() => firm.id),
  role: text("role", { enum: ["admin", "staff"] }).notNull(),
  ...org,
});
const visit = pgTable("visit", { id: text("id").primaryKey(), firmId: text("firm_id"), ...org });

const firmAccess = defineAccess(
  firm,
  {
    office: {
      who: permission("firms.manage"),
      view: allExcept("bankDetails"),
      edit: allExcept("bankDetails", "mrr"),
      can: ["close"],
    },
    admin: { who: memberOf(firmStaff, { role: "admin" }), view: "all", edit: ["name", "website", "bankDetails"] },
    staff: { who: memberOf(firmStaff, { role: "staff" }), view: ["name", "website", "mrr"], edit: ["website"] },
    everyone: { who: signedIn, when: { status: "public" }, view: ["name"] },
  },
  { unlisted: ["status", "createdBy"] },
);

const Shown = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  website: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mrr: Schema.optionalKey(Schema.Int),
  bankDetails: Schema.optionalKey(Schema.String),
});
const Changes = Schema.Struct({
  firmId: Schema.String,
  name: Schema.optionalKey(Schema.String),
  website: Schema.optionalKey(Schema.String),
  mrr: Schema.optionalKey(Schema.Int),
  bankDetails: Schema.optionalKey(Schema.String),
});
const Firms = Schema.Struct({ firms: Schema.Array(Shown) });
const Empty = Schema.Struct({});
const read = { kind: "read", description: "x", access: firmAccess.list, input: Empty, output: Schema.Unknown } as const;

const actions = actionRegistry([
  defineAction({
    name: "firms.list",
    kind: "read",
    http: "GET /firms",
    access: firmAccess.list,
    description: "x",
    input: Schema.Struct({
      bank: Schema.optionalKey(Schema.String),
      sort: Schema.optionalKey(Schema.Literals(["mrr"])),
      limit: Schema.optionalKey(Schema.Int),
    }),
    output: Firms,
    handler: function* ({ bank, sort, limit }) {
      const firms = yield* firmAccess.select({
        where: bank === undefined ? undefined : eq(firm.bankDetails, bank),
        orderBy: sort ? desc(firm.mrr) : undefined,
        limit,
      });
      return { firms };
    },
  }),
  defineAction({
    name: "firms.update",
    kind: "write",
    http: "PATCH /firms/:firmId",
    access: firmAccess.edit("firmId"),
    description: "x",
    input: Changes,
    output: Shown,
    handler: function* ({ firmId, ...changes }) {
      const db = yield* Db;
      yield* db.update(firm).set(changes).where(eq(firm.id, firmId));
      const [changed] = yield* firmAccess.select({ where: eq(firm.id, firmId) });
      return changed ?? { id: firmId, name: "" };
    },
  }),
  defineAction({
    name: "firms.close",
    kind: "write",
    http: "POST /firms/:firmId/close",
    access: firmAccess.can("close", "firmId"),
    description: "Sets a field that no rule lets the caller edit, which is what an ability is for.",
    input: Schema.Struct({ firmId: Schema.String }),
    output: Schema.Void,
    handler: function* ({ firmId }) {
      const db = yield* Db;
      yield* db.update(firm).set({ status: "closed", mrr: 0 }).where(eq(firm.id, firmId));
    },
  }),
  defineAction({
    name: "firms.history",
    kind: "read",
    http: "GET /firms/:firmId/history",
    access: firmAccess.view("firmId"),
    description: "x",
    input: Schema.Struct({ firmId: Schema.String }),
    output: Schema.Struct({ after: Schema.Array(Schema.Unknown) }),
    handler: function* ({ firmId }) {
      return { after: (yield* recordHistory(firm, firmId)).map((change) => change.after) };
    },
  }),
  defineAction({
    name: "firms.export",
    kind: "read",
    http: "GET /firms/export",
    access: permission("firms.export", { everyRow: [firm] }),
    description: "x",
    input: Empty,
    output: Schema.Struct({ banks: Schema.Array(Schema.String) }),
    handler: function* () {
      const db = yield* ReadDb;
      return { banks: (yield* db.select().from(firm).orderBy(firm.id)).map((row) => row.bankDetails) };
    },
  }),
  // Each of these would tell the caller something about a hidden field.
  defineAction({
    ...read,
    name: "leak.row",
    http: "GET /leak/row",
    handler: () => Effect.flatMap(ReadDb, (db) => db.select().from(firm)),
  }),
  defineAction({
    ...read,
    name: "leak.join",
    http: "GET /leak/join",
    handler: () => Effect.flatMap(ReadDb, (db) => db.select().from(visit).leftJoin(firm, eq(firm.id, visit.firmId))),
  }),
  defineAction({
    ...read,
    name: "leak.field",
    http: "GET /leak/field",
    handler: () => Effect.flatMap(ReadDb, (db) => db.select({ a: { b: firm.bankDetails } }).from(firm)),
  }),
  defineAction({
    ...read,
    name: "leak.expression",
    http: "GET /leak/expression",
    handler: () => Effect.flatMap(ReadDb, (db) => db.select({ a: sql`length(${firm.bankDetails})` }).from(firm)),
  }),
  defineAction({
    ...read,
    name: "leak.filter",
    http: "GET /leak/filter",
    handler: () =>
      Effect.flatMap(ReadDb, (db) => db.select({ id: firm.id }).from(firm).where(eq(firm.bankDetails, "bank-f1"))),
  }),
  defineAction({
    ...read,
    name: "leak.sort",
    http: "GET /leak/sort",
    handler: () => Effect.flatMap(ReadDb, (db) => db.select({ id: firm.id }).from(firm).orderBy(firm.mrr)),
  }),
  defineAction({
    ...read,
    name: "leak.raw",
    http: "GET /leak/raw",
    handler: () => Effect.flatMap(ReadDb, (db) => db.select({ n: sql`(select max(mrr) from ${firm})` }).from(visit)),
  }),
  defineAction({
    name: "leak.copy",
    kind: "write",
    http: "POST /leak/copy",
    access: firmAccess.list,
    description: "x",
    input: Empty,
    output: Schema.Unknown,
    handler: () =>
      Effect.flatMap(Db, (db) =>
        db
          .update(firm)
          .set({ name: sql`${firm.bankDetails}` })
          .where(eq(firm.id, "f1")),
      ),
  }),
  defineAction({
    name: "leak.returned",
    kind: "write",
    http: "POST /leak/returned",
    access: firmAccess.list,
    description: "x",
    input: Empty,
    output: Schema.Unknown,
    handler: function* () {
      const db = yield* Db;
      const [row] = yield* db.update(firm).set({ website: "x" }).where(eq(firm.id, "f1"));
      return { copied: { ...row }, bank: row?.bankDetails };
    },
  }),
]);

const pick = <T>(options: readonly [T, ...T[]]): T => options[Math.floor(Math.random() * options.length)] ?? options[0];
const people = ["office", "admin", "staff", "both", "outsider", "exporter"];
const every = ["bankDetails", "createdBy", "id", "mrr", "name", "status", "website"];

describe("rules for fields", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  const start = () => ManagedRuntime.make(Layer.merge(databaseLayer(database.url), WorkflowEngine.layerMemory));
  let runtime: ReturnType<typeof start>;

  const call = (name: string, actorId: string, input: object = {}) =>
    runtime.runPromise(
      runAction(actions, name, input, {
        actorId,
        // dstack:multi-tenant
        orgId: "org",
        // dstack:end multi-tenant
        requestId: "r",
        idempotencyKey: crypto.randomUUID(),
        via: "http",
      }),
    );
  const shownTo = async (person: string, input: object = {}) => {
    const result = await call("firms.list", person, input);
    if (!result.ok) throw new Error(result.error.message);
    const { firms } = Schema.decodeUnknownSync(Firms)(result.value);
    return Object.fromEntries(firms.map(({ id, ...fields }) => [id, Object.keys(fields).toSorted()]));
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(
      `INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
       SELECT id, id, id || '@example.com', true, now(), now() FROM unnest($1::text[]) AS id`,
      [people],
    );
    await pool.query(`
      CREATE TABLE firm (id text PRIMARY KEY, name text NOT NULL, website text, status text NOT NULL,
        mrr integer NOT NULL, bank_details text NOT NULL, created_by text);
      CREATE TABLE firm_staff (id text PRIMARY KEY, person_id text, firm_id text, role text NOT NULL);
      CREATE TABLE visit (id text PRIMARY KEY, firm_id text);
      INSERT INTO dstack.permission VALUES ('firms.manage'), ('firms.export');
    `);
    // dstack:multi-tenant
    await addOrg(pool, "org", people);
    for (const table of ["firm", "firm_staff", "visit"]) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN org_id text NOT NULL DEFAULT 'org'`);
    }
    await pool.query(
      "INSERT INTO dstack.permission_grants (org_id, actor_id, permission) VALUES ('org', 'office', 'firms.manage'), ('org', 'exporter', 'firms.export')",
    );
    // dstack:end multi-tenant
    // dstack:single-tenant
    // await pool.query(
    //   "INSERT INTO dstack.permission_grants (actor_id, permission) VALUES ('office', 'firms.manage'), ('exporter', 'firms.export')",
    // );
    // dstack:end single-tenant
    installErrorLog(pool);
    runtime = start();
  });
  beforeEach(async () => {
    await pool.query("TRUNCATE firm, firm_staff, visit, dstack.change_log, dstack.error_log");
    await pool.query(`
      INSERT INTO firm VALUES ('f1', 'One', NULL, 'live', 10, 'bank-f1', 'x'), ('f2', 'Two', 'two.com', 'live', 30, 'bank-f2', 'x'),
        ('f3', 'Three', NULL, 'public', 20, 'bank-f3', 'x');
      INSERT INTO firm_staff VALUES ('s1', 'admin', 'f1', 'admin'), ('s2', 'staff', 'f1', 'staff'),
        ('s3', 'both', 'f1', 'admin'), ('s4', 'both', 'f2', 'staff');
      INSERT INTO visit VALUES ('v1', 'f1');
    `);
  });
  afterAll(async () => {
    installErrorLog(undefined);
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });

  it("leaves out the fields a person may not see, record by record", async () => {
    const most = ["mrr", "name", "website"];
    const all = ["bankDetails", ...most];
    expect(await shownTo("office")).toEqual({ f1: most, f2: most, f3: most });
    expect(await shownTo("admin")).toEqual({ f1: all, f3: ["name"] });
    expect(await shownTo("staff")).toEqual({ f1: most, f3: ["name"] });
    expect(await shownTo("both")).toEqual({ f1: all, f2: most, f3: ["name"] });
    expect(await shownTo("outsider")).toEqual({ f3: ["name"] });
  });

  it("filters and sorts by a hidden field only where the person can see it", async () => {
    expect(await shownTo("admin", { bank: "bank-f1" })).toHaveProperty("f1");
    expect(await shownTo("staff", { bank: "bank-f1" })).toEqual({});
    expect(await shownTo("office", { bank: "bank-f1" })).toEqual({});
    expect(Object.keys(await shownTo("office", { sort: "mrr" }))).toEqual(["f2", "f3", "f1"]);
    expect(Object.keys(await shownTo("both", { sort: "mrr" }))).toEqual(["f2", "f1"]);
    expect(Object.keys(await shownTo("office", { sort: "mrr", limit: 1 }))).toEqual(["f2"]);
  });

  it.each([
    ["staff", "f1", { website: "a.com" }, "ok"],
    ["staff", "f1", { website: "a.com", name: "New" }, "forbidden"],
    ["staff", "f1", { mrr: 1 }, "forbidden"],
    ["admin", "f1", { bankDetails: "new" }, "ok"],
    ["admin", "f1", { mrr: 1 }, "forbidden"],
    ["office", "f2", { name: "New" }, "ok"],
    ["office", "f2", { bankDetails: "new" }, "forbidden"],
    ["both", "f2", { bankDetails: "new" }, "forbidden"],
  ])("answers %s changing %s to %j with %s", async (person, firmId, changes, outcome) => {
    const before = await pool.query("SELECT * FROM firm ORDER BY id");
    const result = await call("firms.update", person, { firmId, ...changes });
    expect(result.ok ? "ok" : result.error.code).toBe(outcome);
    const after = await pool.query("SELECT * FROM firm ORDER BY id");
    expect(JSON.stringify(after.rows) === JSON.stringify(before.rows)).toBe(outcome === "forbidden");
  });

  it("lets an ability change what the action is about", async () => {
    expect(await call("firms.close", "office", { firmId: "f1" })).toMatchObject({ ok: true });
    expect((await pool.query("SELECT status, mrr FROM firm WHERE id = 'f1'")).rows).toEqual([
      { status: "closed", mrr: 0 },
    ]);
  });

  it("follows the same rules in a record's history", async () => {
    await call("firms.update", "admin", { firmId: "f1", bankDetails: "secret-bank" });
    const historyFor = async (person: string) => JSON.stringify(await call("firms.history", person, { firmId: "f1" }));
    expect(await historyFor("admin")).toContain("secret-bank");
    const forStaff = await historyFor("staff");
    expect(forStaff).toContain('"name":"One"');
    expect(forStaff).not.toMatch(/bank|status|createdBy/);
  });

  it("shows every field only where the action says so", async () => {
    expect(await call("firms.export", "exporter")).toEqual({
      ok: true,
      value: { banks: ["bank-f1", "bank-f2", "bank-f3"] },
    });
  });

  // Also for the admin, who may see the field: the mistake is in the code, whoever calls it.
  it.each(["row", "join", "field", "expression", "filter", "sort", "raw", "copy", "returned"])(
    "refuses to leak through a %s",
    async (name) => {
      expect(await call(`leak.${name}`, "admin")).toMatchObject({ ok: false, error: { code: "internal" } });
      const { rows } = await pool.query<{ message: string }>("SELECT message FROM dstack.error_log");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.message).toMatch(/hidden from some people|has access rules/);
    },
  );

  it("agrees with a plain reading of the rules on scrambled data", async () => {
    for (let round = 0; round < 25; round += 1) {
      const firms = Array.from({ length: 6 }, (_, index) => ({ id: `r${index}`, status: pick(["live", "public"]) }));
      const links = Array.from({ length: 8 }, (_, index) => ({
        id: `r${index}`,
        who: pick(["admin", "staff", "both", "outsider"]),
        firm: `r${Math.floor(Math.random() * 6)}`,
        role: pick(["admin", "staff"]),
      }));
      await pool.query("DELETE FROM firm_staff; DELETE FROM firm");
      await pool.query(
        "INSERT INTO firm SELECT id, id, id, status, 1, id, id FROM jsonb_to_recordset($1) AS r(id text, status text)",
        [JSON.stringify(firms)],
      );
      await pool.query(
        "INSERT INTO firm_staff SELECT id, who, firm, role FROM jsonb_to_recordset($1) AS r(id text, who text, firm text, role text)",
        [JSON.stringify(links)],
      );
      const expected = (person: string) => {
        const is = (firmId: string, role: string) =>
          links.some((each) => each.who === person && each.firm === firmId && each.role === role);
        const fields = ({ id, status }: (typeof firms)[number]): string[] => [
          ...(person === "office" ? every.filter((field) => field !== "bankDetails") : []),
          ...(is(id, "admin") ? every : []),
          ...(is(id, "staff") ? ["id", "name", "website", "mrr"] : []),
          ...(status === "public" ? ["id", "name"] : []),
        ];
        const seen = firms.map((each) => [each.id, [...new Set(fields(each))]] as const);
        return Object.fromEntries(seen.filter(([, shown]) => shown.length > 0));
      };
      await runtime.runPromise(compareAccess(firmAccess, people, expected));
    }
  });
});

describe("mistakes in rules for fields", () => {
  it("stops at a field nobody has decided about, such as a new column", () => {
    expect(() => defineAccess(visit, { a: { who: signedIn, view: [] } })).toThrow(
      /visit: no rule says who can see firmId/,
    );
    expect(() => defineAccess(visit, { a: { who: signedIn, view: [] } }, { unlisted: ["firmId"] })).not.toThrow();
    expect(() => defineAccess(visit, { a: { who: signedIn, view: "all" } })).not.toThrow();
  });

  it("knows the columns, and which fields may be missing", () => {
    // @ts-expect-error The table has no such column.
    expect(() => defineAccess(visit, { a: { who: signedIn, view: ["nothing"] } })).toThrow(/firmId/);
    const reading = Effect.map(firmAccess.select(), (rows) => {
      const [row] = rows;
      // @ts-expect-error Some people do not see the bank details.
      const bank: string | null = row?.bankDetails ?? undefined;
      const name: string | undefined = row?.name;
      return [bank, name];
    });
    const whole = Effect.map(firmAccess.select({ everyField: true }), ([row]): string | undefined => row?.bankDetails);
    expect([Effect.isEffect(reading), Effect.isEffect(whole)]).toEqual([true, true]);
    expect(firmAccess.hideable).toEqual(["website", "status", "mrr", "bankDetails", "createdBy"]);
  });
});
