import { and, eq } from "drizzle-orm";
import { alias, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionRegistry, defineAction, type RunRequest } from "../../src/core/action.js";
import { Db, ReadDb } from "../../src/core/context.js";
import { anyone, anything, from, having, link, linked, memberOf, owner, signedIn } from "../../src/core/links.js";
import { recordHistory } from "../../src/core/logs.js";
import { defineAccess, permission } from "../../src/core/record-access.js";
import { runAction } from "../../src/core/runner.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { user } from "../../src/db/platform-schema.js";
// defect:multi-tenant
import { addOrg } from "../support/access.js";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const id = () => text("id").primaryKey();
const person = (name: string) => text(name).references(() => user.id);
// defect:multi-tenant
const org = { orgId: text("org_id").notNull().default("org") };
// defect:end multi-tenant
// defect:single-tenant
// const org = {};
// defect:end single-tenant

const company = pgTable("company", {
  id: id(),
  name: text("name").notNull(),
  status: text("status").notNull(),
  ...org,
});
const ofCompany = () => text("company_id").references(() => company.id);
const staff = pgTable("staff", {
  id: id(),
  personId: person("person_id"),
  companyId: ofCompany(),
  role: text("role", { enum: ["admin", "staff"] }).notNull(),
  ...org,
});
const pairing = pgTable("pairing", {
  id: id(),
  mentorId: person("mentor_id"),
  bookedById: person("booked_by_id"),
  companyId: ofCompany(),
  endedAt: timestamp("ended_at"),
  ...org,
});
const note = pgTable("note", { id: id(), companyId: ofCompany(), authorId: person("author_id"), ...org });

const mentorOf = link(pairing, { from: "mentorId", to: "companyId", where: { endedAt: null } });
const companyAccess = defineAccess(company, {
  backOffice: { who: permission("companies.manage"), view: "all", edit: "all", can: ["archive"] },
  admin: { who: memberOf(staff, { role: "admin" }), view: "all", edit: "all" },
  staff: { who: memberOf(staff, { role: "staff" }), view: "all" },
  mentor: { who: linked([mentorOf]), view: "all" },
  everyone: { who: signedIn, when: { status: "public" }, view: "all" },
});
defineAccess(note, {
  author: { who: owner("authorId"), view: "all", edit: "all" },
  mentor: { who: linked([mentorOf], "companyId"), view: "all" },
});

const article = pgTable("article", {
  id: id(),
  title: text("title").notNull(),
  source: text("source").notNull(),
  status: text("status").notNull(),
  ...org,
});
const articleAccess = defineAccess(
  article,
  {
    reader: { who: anyone, when: { status: "published" }, view: ["title", "status"] },
    office: { who: permission("companies.manage"), view: "all", edit: "all" },
  },
  {
    // defect:multi-tenant
    unlisted: ["source", "orgId"],
    // defect:end multi-tenant
    // defect:single-tenant
    // unlisted: ["source"],
    // defect:end single-tenant
  },
);
const Article = Schema.Struct({ id: Schema.String, title: Schema.String, source: Schema.optionalKey(Schema.String) });

const One = Schema.Struct({ companyId: Schema.String });
const Names = Schema.Struct({ names: Schema.Array(Schema.String) });
const actions = actionRegistry([
  defineAction({
    name: "articles.list",
    kind: "read",
    http: "GET /articles",
    access: "public",
    description: "x",
    input: Schema.Struct({}),
    output: Schema.Struct({ articles: Schema.Array(Article) }),
    handler: function* () {
      return { articles: yield* articleAccess.select({ orderBy: [article.id] }) };
    },
  }),
  defineAction({
    name: "articles.deface",
    kind: "write",
    http: "POST /articles/deface",
    access: "public",
    description: "Tries to change every article.",
    input: Schema.Struct({}),
    output: Schema.Struct({ changed: Schema.Int }),
    handler: function* () {
      const db = yield* Db;
      const rows = yield* db.update(article).set({ title: "x" }).where(eq(article.id, article.id));
      return { changed: rows.length };
    },
  }),
  defineAction({
    name: "companies.list",
    kind: "read",
    http: "GET /companies/list",
    access: companyAccess.list,
    description: "x",
    input: Schema.Struct({}),
    output: Names,
    handler: function* () {
      const db = yield* ReadDb;
      return { names: (yield* db.select().from(company).orderBy(company.id)).map((row) => row.id) };
    },
  }),
  defineAction({
    name: "companies.export",
    kind: "read",
    http: "GET /companies/export",
    access: permission("companies.export", { everyRow: [company] }),
    description: "x",
    input: Schema.Struct({}),
    output: Names,
    handler: function* () {
      const db = yield* ReadDb;
      return { names: (yield* db.select().from(company).orderBy(company.id)).map((row) => row.id) };
    },
  }),
  defineAction({
    name: "companies.notes",
    kind: "read",
    http: "GET /companies/notes",
    access: companyAccess.view("companyId"),
    description: "Joins, an alias, and the history.",
    input: One,
    output: Schema.Struct({ notes: Schema.Array(Schema.String), others: Schema.Int, changes: Schema.Int }),
    handler: function* ({ companyId }) {
      const db = yield* ReadDb;
      const other = alias(company, "other");
      const notes = yield* db
        .select({ id: note.id })
        .from(company)
        .innerJoin(note, eq(note.companyId, company.id))
        .where(eq(company.id, companyId));
      const others = yield* db.select().from(other);
      const changes = yield* recordHistory(company, "c3");
      return { notes: notes.map((row) => row.id), others: others.length, changes: changes.length };
    },
  }),
  defineAction({
    name: "companies.rename",
    kind: "write",
    http: "POST /companies/rename",
    access: companyAccess.edit("companyId"),
    description: "Also tries to rename every other company.",
    input: Schema.Struct({ companyId: Schema.String, name: Schema.String }),
    output: Schema.Struct({ renamed: Schema.Int }),
    handler: function* ({ name }) {
      const db = yield* Db;
      const rows = yield* db
        .update(company)
        .set({ name })
        .where(and(eq(company.status, company.status)));
      return { renamed: rows.length };
    },
  }),
  defineAction({
    name: "companies.archive",
    kind: "write",
    http: "POST /companies/archive",
    access: companyAccess.can("archive", "companyId"),
    description: "x",
    input: One,
    output: Schema.Void,
    handler: function* ({ companyId }) {
      const db = yield* Db;
      yield* db.update(company).set({ status: "archived" }).where(eq(company.id, companyId));
    },
  }),
]);

const raise = (): never => {
  throw new Error("nothing to pick from");
};
const pick = <T>(options: readonly T[]): T => options[Math.floor(Math.random() * options.length)] ?? raise();

const people = ["office", "admin", "staff", "mentor", "former", "outsider"];

describe("access rules", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  const start = () => ManagedRuntime.make(Layer.merge(databaseLayer(database.url), WorkflowEngine.layerMemory));
  let runtime: ReturnType<typeof start>;

  const call = (name: string, actorId: string | null, input: object = {}, more: Partial<RunRequest> = {}) =>
    runtime.runPromise(
      runAction(actions, name, input, {
        actorId,
        // defect:multi-tenant
        orgId: "org",
        // defect:end multi-tenant
        requestId: "r",
        idempotencyKey: crypto.randomUUID(),
        via: "http",
        ...more,
      }),
    );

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
      CREATE TABLE company (id text PRIMARY KEY, name text NOT NULL, status text NOT NULL);
      CREATE TABLE staff (id text PRIMARY KEY, person_id text, company_id text, role text NOT NULL);
      CREATE TABLE pairing (id text PRIMARY KEY, mentor_id text, booked_by_id text, company_id text, ended_at timestamp);
      CREATE TABLE note (id text PRIMARY KEY, company_id text, author_id text);
      CREATE TABLE article (id text PRIMARY KEY, title text NOT NULL, source text NOT NULL, status text NOT NULL);
    `);
    // defect:multi-tenant
    await addOrg(pool, "org", people);
    await addOrg(pool, "other", ["mentor"]);
    for (const table of ["company", "staff", "pairing", "note", "article"]) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN org_id text NOT NULL DEFAULT 'org'`);
    }
    // defect:end multi-tenant
    await pool.query(`
      INSERT INTO company VALUES ('c1', 'One', 'live'), ('c2', 'Two', 'live'), ('c3', 'Three', 'live'), ('c4', 'Four', 'public');
      INSERT INTO staff VALUES ('s1', 'admin', 'c1', 'admin'), ('s2', 'staff', 'c1', 'staff');
      INSERT INTO pairing VALUES ('p1', 'mentor', 'former', 'c2', NULL), ('p2', 'former', 'mentor', 'c3', now());
      INSERT INTO note VALUES ('n1', 'c2', 'admin'), ('n2', 'c1', 'admin');
      INSERT INTO article VALUES ('a1', 'Out', 'tip', 'published'), ('a2', 'Not yet', 'tip', 'draft');
      INSERT INTO defect.permission VALUES ('companies.manage'), ('companies.export');
    `);
    // defect:multi-tenant
    await pool.query("INSERT INTO company VALUES ('x1', 'Elsewhere', 'public', 'other')");
    await pool.query("INSERT INTO pairing VALUES ('p3', 'mentor', NULL, 'c3', NULL, 'other')");
    await pool.query(
      "INSERT INTO defect.permission_grants (org_id, actor_id, permission) VALUES ('org', 'office', 'companies.manage'), ('org', 'outsider', 'companies.export')",
    );
    // defect:end multi-tenant
    // defect:single-tenant
    // await pool.query(
    //   "INSERT INTO defect.permission_grants (actor_id, permission) VALUES ('office', 'companies.manage'), ('outsider', 'companies.export')",
    // );
    // defect:end single-tenant
    runtime = start();
  });
  afterAll(async () => {
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });

  it.each([
    ["office", ["c1", "c2", "c3", "c4"]],
    ["admin", ["c1", "c4"]],
    ["staff", ["c1", "c4"]],
    ["mentor", ["c2", "c4"]],
    ["former", ["c4"]],
    ["outsider", ["c4"]],
  ])("shows %s only their companies in a list", async (actorId, names) => {
    expect(await call("companies.list", actorId)).toEqual({ ok: true, value: { names } });
  });

  it("shows strangers what a rule for anyone shows, and lets them change nothing", async () => {
    const published = { id: "a1", title: "Out" };
    expect(await call("articles.list", null)).toEqual({ ok: true, value: { articles: [published] } });
    expect(await call("articles.list", "outsider")).toEqual({ ok: true, value: { articles: [published] } });
    expect(await call("articles.list", "office")).toEqual({
      ok: true,
      value: {
        articles: [
          { ...published, source: "tip" },
          { id: "a2", title: "Not yet", source: "tip" },
        ],
      },
    });
    expect(await call("articles.deface", null)).toEqual({ ok: true, value: { changed: 0 } });
    expect(await call("companies.list", null)).toMatchObject({ error: { code: "unauthenticated" } });
  });

  it("refuses a rule that lets anyone change things", () => {
    const table = pgTable("open", { id: id() });
    expect(() => defineAccess(table, { all: { who: anyone, view: "all", edit: "all" } })).toThrow("can only show");
    expect(() => defineAccess(table, { all: { who: [signedIn, anyone], view: "all", can: ["x"] } })).toThrow(
      "can only show",
    );
  });

  it("shows every row only where the action says so", async () => {
    expect(await call("companies.export", "outsider")).toMatchObject({ value: { names: ["c1", "c2", "c3", "c4"] } });
    expect(await call("companies.export", "admin")).toMatchObject({ error: { code: "forbidden" } });
  });

  it.each([
    ["office", "c2", "ok"],
    ["admin", "c1", "ok"],
    ["admin", "c2", "not_found"],
    ["admin", "c4", "forbidden"],
    ["staff", "c1", "forbidden"],
    ["mentor", "c2", "forbidden"],
    ["former", "c3", "not_found"],
    ["outsider", "c1", "not_found"],
    ["outsider", "nothing", "not_found"],
  ])("answers %s editing %s with %s", async (actorId, companyId, code) => {
    const result = await call("companies.rename", actorId, { companyId, name: "New" });
    expect(result.ok ? "ok" : result.error.code).toBe(code);
  });

  it("changes only the rows a person may edit, whatever the handler asks for", async () => {
    expect(await call("companies.rename", "admin", { companyId: "c1", name: "A" })).toMatchObject({
      value: { renamed: 1 },
    });
  });

  it("gives abilities by name, to people and to workflows with the permission", async () => {
    await pool.query("INSERT INTO company VALUES ('c8', 'Eight', 'live'), ('c9', 'Nine', 'live')");
    expect(await call("companies.archive", "admin", { companyId: "c1" })).toMatchObject({
      error: { code: "forbidden" },
    });
    expect(await call("companies.archive", "office", { companyId: "c8" })).toMatchObject({ ok: true });
    const workflow = { via: "workflow", grants: ["companies.manage"] } as const;
    expect(await call("companies.archive", "workflow:w", { companyId: "c9" }, workflow)).toMatchObject({ ok: true });
    // A workflow named like a person does not get that person's records.
    expect(await call("companies.archive", "office", { companyId: "c9" }, { ...workflow, grants: [] })).toMatchObject({
      error: { code: "not_found" },
    });
    await pool.query("DELETE FROM company WHERE id IN ('c8', 'c9')");
  });

  it("limits joined tables, aliases and the change history too", async () => {
    // The admin wrote a note on c1. The mentor sees c2's note through the pairing.
    expect(await call("companies.notes", "admin", { companyId: "c1" })).toMatchObject({
      value: { notes: ["n2"], others: 2, changes: 0 },
    });
    expect(await call("companies.notes", "staff", { companyId: "c1" })).toMatchObject({ value: { notes: [] } });
    expect(await call("companies.notes", "mentor", { companyId: "c2" })).toMatchObject({ value: { notes: ["n1"] } });
    await call("companies.rename", "office", { companyId: "c3", name: "Changed" });
    expect(await call("companies.notes", "admin", { companyId: "c1" })).toMatchObject({ value: { changes: 0 } });
    expect(await call("companies.notes", "office", { companyId: "c3" })).toMatchObject({
      value: { changes: expect.any(Number) },
    });
  });

  it("agrees with a plain reading of the rules on scrambled data", async () => {
    const companies = Array.from({ length: 12 }, (_, index) => ({
      id: `r${index}`,
      status: pick(["live", "public", "archived"]),
    }));
    for (let round = 0; round < 15; round += 1) {
      const staffed = Array.from({ length: 10 }, (_, index) => ({
        id: `r${index}`,
        who: pick(people),
        what: pick(companies).id,
      }));
      const pairs = staffed.map((each) => ({
        ...each,
        who: pick(people),
        what: pick(companies).id,
        ended: pick([true, false]),
      }));
      // One statement each. Row by row, this took longer than a test may on a busy machine.
      await pool.query("DELETE FROM pairing; DELETE FROM staff; DELETE FROM company");
      await pool.query(
        "INSERT INTO company SELECT id, id, status FROM jsonb_to_recordset($1) AS r(id text, status text)",
        [JSON.stringify(companies)],
      );
      await pool.query(
        "INSERT INTO staff SELECT id, who, what, 'staff' FROM jsonb_to_recordset($1) AS r(id text, who text, what text)",
        [JSON.stringify(staffed)],
      );
      await pool.query(
        `INSERT INTO pairing SELECT id, who, NULL, what, CASE WHEN ended THEN now() END
           FROM jsonb_to_recordset($1) AS r(id text, who text, what text, ended boolean)`,
        [JSON.stringify(pairs)],
      );
      for (const who of people) {
        const expected = companies.filter(
          (each) =>
            who === "office" ||
            each.status === "public" ||
            staffed.some((row) => row.who === who && row.what === each.id) ||
            pairs.some((row) => row.who === who && row.what === each.id && !row.ended),
        );
        const result = await call("companies.list", who);
        expect(result).toEqual({ ok: true, value: { names: expected.map((each) => each.id).toSorted() } });
      }
    }
  });
});

const rule = (who: Parameters<typeof linked>[0], at?: string) => () =>
  defineAccess(note, { wrong: { who: linked(who, at), view: "all" } });

describe("mistakes in access rules", () => {
  it("refuses a swapped or unrelated column", () => {
    const swapped = link(pairing, { from: "companyId", to: "mentorId", where: { endedAt: null } });
    expect(rule([swapped], "companyId")).toThrow(/auth\.user\.id and pairing\.companyId are different things/);
    expect(rule([mentorOf], "authorId")).toThrow(/pairing\.companyId and note\.authorId are different things/);
    // @ts-expect-error The table has no such column.
    const unknown = () => link(pairing, { from: "nobodyId", to: "companyId", where: { endedAt: null } });
    expect(rule([unknown()], "companyId")).toThrow(/pairing has no column nobodyId/);
    // @ts-expect-error The column cannot hold this value.
    memberOf(staff, { role: "owner" });
  });

  it("asks about a column that says a link has ended", () => {
    const forgetful = link(pairing, { from: "mentorId", to: "companyId" });
    expect(rule([forgetful], "companyId")).toThrow(/endedAt is not mentioned/);
    const deliberate = link(pairing, { from: "mentorId", to: "companyId", where: { endedAt: anything } });
    expect(rule([deliberate], "companyId")).not.toThrow();
    expect(() =>
      defineAccess(company, {
        a: { who: signedIn, has: [having(pairing, company, { companyId: "id" })], view: "all" },
      }),
    ).toThrow(/endedAt is not mentioned/);
  });

  it("asks which column is meant when there are several, and refuses a later step in `same`", () => {
    expect(() => defineAccess(company, { a: { who: memberOf(pairing, { endedAt: null }), view: "all" } })).toThrow(
      /2 columns pointing at auth\.user\.id/,
    );
    const staffOf = link(staff, { from: "personId", to: "companyId" });
    const wandering = link(pairing, {
      from: "companyId",
      to: "companyId",
      where: { endedAt: null },
      same: { companyId: from(staffOf, "companyId") },
    });
    expect(rule([wandering], "companyId")).toThrow();
    expect(rule([staffOf, wandering], "companyId")).not.toThrow();
  });

  it("refuses an ability no rule names, and an input the action does not have", () => {
    // @ts-expect-error No rule says who may delete.
    companyAccess.can("delete", "companyId");
    const common = {
      kind: "read",
      http: "GET /x",
      description: "x",
      output: Schema.Void,
      handler: () => Effect.void,
    } as const;
    // @ts-expect-error The input is called companyId.
    defineAction({ ...common, name: "a", input: One, access: companyAccess.view("id") });
    // @ts-expect-error `access` has no default.
    expect(() => defineAction({ ...common, name: "b", input: One })).toThrow();
    expect(companyAccess.abilities).toEqual(["archive"]);
  });
});
