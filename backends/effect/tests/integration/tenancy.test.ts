// dstack:feature mcp
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
// dstack:end mcp
import { count, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { pgTable, text } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { scopeToOrg } from "../../src/core/tenancy.js";
import { member, organisation, permission, session, user } from "../../src/db/platform-schema.js";
import { migrate } from "../../src/db/migrate.js";
import { addOrg } from "../support/access.js";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, callAction, post, type RunningServer, signUp } from "../support/server.js";

const Created = z.object({ id: z.string() });
const Invited = z.object({ invitationId: z.string() });
type Person = Awaited<ReturnType<typeof signUp>>;

describe("two organisations in one database", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;
  let pool: pg.Pool;
  let ada: Person;
  let grace: Person;
  let acme = "";
  let globex = "";
  let calls = 0;

  const act = (person: Person, name: string, input: object, headers: Record<string, string> = {}) => {
    calls += 1;
    return callAction(server.url, name, input, {
      authorization: person.authorization,
      "idempotency-key": `call-${calls}`,
      ...headers,
    });
  };
  const auth = (person: Person, path: string, body: unknown) =>
    post(`${server.url}/api/auth/organization/${path}`, body, {
      authorization: person.authorization,
      origin: server.url,
    });
  const createOrg = async (person: Person, slug: string) =>
    Created.parse((await auth(person, "create", { name: slug, slug })).body).id;
  /** A person whose address is verified, which an app that sends email asks of whoever accepts an invitation. */
  const signUpVerified = async () => {
    const person = await signUp(server.url);
    await pool.query('UPDATE auth."user" SET email_verified = true WHERE id = $1', [person.userId]);
    return person;
  };
  const invite = async (person: Person, email: string, role?: string) => {
    const invited = await act(person, "org.invite", { email, ...(role ? { role } : {}) });
    expect(invited).toMatchObject({ status: 200 });
    return Invited.parse(invited.body).invitationId;
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
    pool = new pg.Pool({ connectionString: database.url });
    ada = await signUp(server.url);
    grace = await signUp(server.url);
    acme = await createOrg(ada, "acme");
    globex = await createOrg(grace, "globex");
    for (const orgId of [acme, globex, null]) {
      await pool.query(
        `INSERT INTO dstack.error_log (id, created_at, source, fingerprint, error_type, message, org_id)
         VALUES (gen_random_uuid(), now(), 'process', 'same', 'Error', $1, $2)`,
        [`only for ${orgId === acme ? "acme" : orgId === globex ? "globex" : "operators"}`, orgId],
      );
    }
    await act(ada, "roles.save", { name: "acme-secret", permissions: [] });
    await act(grace, "roles.save", { name: "globex-secret", permissions: [] });
  }, 60_000);
  afterAll(async () => {
    await pool.end();
    server.signal("SIGKILL");
    await server.exited;
    await database.drop();
  });

  it("makes whoever creates an organisation its admin, with roles of its own", async () => {
    const { body, status } = await act(ada, "roles.list", {});
    expect(status).toBe(200);
    expect(body).toMatchObject({
      roles: expect.arrayContaining([expect.objectContaining({ name: "admin", holders: [ada.userId] })]),
    });
  });

  const seen: [string, string, () => Person][] = [
    ["acme", "globex", () => ada],
    ["globex", "acme", () => grace],
  ];
  it.each(seen)("shows %s its own rows and none of %s's over HTTP and chat", async (own, other, person) => {
    const answers = [
      await act(person(), "roles.list", {}),
      await act(person(), "errors.list", { fingerprint: "same" }),
      await post(`${server.url}/chat`, { action: "roles.list" }, { authorization: person().authorization }),
      await post(
        `${server.url}/chat`,
        { action: "errors.list", input: { fingerprint: "same" } },
        { authorization: person().authorization },
      ),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(JSON.stringify(answer.body)).toContain(own);
      expect(JSON.stringify(answer.body)).not.toContain(other);
      expect(JSON.stringify(answer.body)).not.toContain("operators");
    }
    expect(answers[1]?.body).toMatchObject({ groups: [{ count: 1 }] });
  });

  // dstack:feature mcp
  it.each(seen)("shows %s its own rows and none of %s's over MCP", async (own, other, person) => {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
        requestInit: { headers: { authorization: person().authorization } },
      }),
    );
    for (const call of [
      { name: "roles.list", arguments: {} },
      { name: "errors.list", arguments: { fingerprint: "same" } },
    ]) {
      const answer = JSON.stringify(await client.callTool(call));
      expect(answer).toContain(own);
      expect(answer).not.toContain(other);
    }
    await client.close();
  });
  // dstack:end mcp

  it("refuses a caller who names an organisation they do not belong to, and logs nothing there", async () => {
    const intruder = await act(ada, "roles.list", {}, { "x-dstack-org": globex });
    expect(intruder).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
    const write = await act(ada, "roles.save", { name: "mine", permissions: [] }, { "x-dstack-org": globex });
    expect(write.status).toBe(403);
    const { rows } = await pool.query("SELECT 1 FROM dstack.action_log WHERE org_id = $1 AND actor_id = $2", [
      globex,
      ada.userId,
    ]);
    expect(rows).toHaveLength(0);
    expect((await auth(ada, "set-active", { organizationId: globex })).status).toBeGreaterThanOrEqual(400);
  });

  it("cannot reach another organisation's people or roles by naming them", async () => {
    expect((await act(ada, "roles.assign", { userId: grace.userId, role: "member" })).status).toBe(404);
    expect((await act(ada, "roles.assign", { userId: ada.userId, role: "globex-secret" })).status).toBe(404);
    expect((await act(ada, "org.removeMember", { userId: grace.userId })).status).toBe(404);
    expect((await act(ada, "org.setRole", { userId: grace.userId, role: "member" })).status).toBe(404);
  });

  it("keeps one idempotency key apart in two organisations", async () => {
    const both = await signUp(server.url);
    for (const orgId of [acme, globex]) await addOrg(pool, orgId, [both.userId]);
    await pool.query(
      `INSERT INTO dstack.user_role (org_id, user_id, role_id)
       SELECT org_id, $1, id FROM dstack.role WHERE name = 'admin' AND org_id = ANY($2)`,
      [both.userId, [acme, globex]],
    );
    // Two organisations, none of them chosen.
    expect((await act(both, "roles.list", {})).status).toBe(403);
    for (const orgId of [acme, globex]) {
      const headers = { "x-dstack-org": orgId, "idempotency-key": "the-same" };
      expect((await act(both, "roles.save", { name: "shared-name", permissions: [] }, headers)).status).toBe(200);
    }
    const { rows } = await pool.query("SELECT org_id FROM dstack.role WHERE name = 'shared-name'");
    expect(rows).toHaveLength(2);
    // The session can remember a choice instead.
    expect((await auth(both, "set-active", { organizationId: globex })).status).toBe(200);
    expect(JSON.stringify((await act(both, "roles.list", {})).body)).toContain("globex-secret");
    await pool.query("DELETE FROM auth.member WHERE user_id = $1", [both.userId]);
  });

  it("invites someone with a role, and removes them with it, all in the logs", async () => {
    const newcomer = await signUpVerified();
    expect((await act(newcomer, "errors.list", {})).status).toBe(403);
    const invitationId = await invite(ada, newcomer.email.toUpperCase(), "auditor");

    // Only the person invited can accept.
    expect((await auth(grace, "accept-invitation", { invitationId })).status).toBeGreaterThanOrEqual(400);
    expect((await auth(newcomer, "accept-invitation", { invitationId })).status).toBe(200);
    expect((await act(newcomer, "errors.list", {})).status).toBe(200);
    expect((await act(newcomer, "org.invite", { email: "x@example.com" })).status).toBe(403);
    expect((await act(ada, "org.invite", { email: newcomer.email })).status).toBe(409);

    expect((await act(ada, "org.setRole", { userId: newcomer.userId, role: "member" })).status).toBe(200);
    expect((await act(newcomer, "errors.list", {})).status).toBe(403);
    expect((await act(ada, "org.setRole", { userId: newcomer.userId, role: "auditor" })).status).toBe(200);
    expect((await act(newcomer, "errors.list", {})).status).toBe(200);

    expect((await act(ada, "org.removeMember", { userId: newcomer.userId })).status).toBe(200);
    // Their session still names the organisation, and no longer counts.
    expect((await act(newcomer, "errors.list", {})).status).toBe(403);
    const { rows } = await pool.query<{ change: string }>(
      `SELECT DISTINCT a.action || ' ' || c.op || ' ' || c.record_table AS change
         FROM dstack.change_log c JOIN dstack.action_log a ON a.id = c.action_log_id
        WHERE a.action LIKE 'org.%' AND a.org_id = $1 AND c.org_id = $1`,
      [acme],
    );
    expect(rows.map((row) => row.change)).toEqual(
      expect.arrayContaining([
        "org.invite insert auth.invitation",
        "org.setRole delete dstack.user_role",
        "org.setRole insert dstack.user_role",
        "org.removeMember delete auth.member",
        "org.removeMember delete dstack.user_role",
      ]),
    );
  });

  it("replaces an earlier invitation, and gives out no permission the inviter lacks", async () => {
    const newcomer = await signUpVerified();
    const first = await invite(ada, newcomer.email);
    const second = await invite(ada, newcomer.email);
    expect((await auth(newcomer, "accept-invitation", { invitationId: first })).status).toBeGreaterThanOrEqual(400);
    expect((await auth(newcomer, "accept-invitation", { invitationId: second })).status).toBe(200);

    await act(ada, "roles.save", { name: "inviter", permissions: ["org.invite", "org.remove-member", "org.set-role"] });
    await act(ada, "org.setRole", { userId: newcomer.userId, role: "inviter" });
    const refused = [
      await act(newcomer, "org.invite", { email: "x@example.com", role: "admin" }),
      await act(newcomer, "org.setRole", { userId: newcomer.userId, role: "admin" }),
    ];
    for (const answer of refused) expect(answer).toMatchObject({ status: 403 });
    expect((await act(newcomer, "org.invite", { email: "x@example.com" })).status).toBe(200);
  });

  it.each(["list-members", "get-full-organization", "list-invitations", "get-active-member-role"])(
    "does not answer %s about an organisation the caller is not in",
    async (path) => {
      const url = `${server.url}/api/auth/organization/${path}?organizationId=${globex}`;
      const response = await fetch(url, { headers: { authorization: ada.authorization } });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await response.text()).not.toContain(grace.userId);
    },
  );

  it("keeps the last admin", async () => {
    expect((await act(grace, "org.removeMember", { userId: grace.userId })).status).toBe(409);
    expect((await act(grace, "org.setRole", { userId: grace.userId, role: "member" })).status).toBe(409);
  });

  it.each([
    "invite-member",
    "remove-member",
    "update-member-role",
    "leave",
    "delete",
    "update",
    "cancel-invitation",
    "leave/",
    "%6Ceave",
    "/leave",
    "LEAVE",
  ])("leaves %s to the actions, which check permissions and log", async (path) => {
    const response = await fetch(`${server.url}/api/auth/organization/${path}`, {
      method: "POST",
      headers: { authorization: ada.authorization, origin: server.url, "content-type": "application/json" },
      body: JSON.stringify({ organizationId: acme }),
    });
    expect(response.status).toBe(404);
  });
});

describe("scopeToOrg", () => {
  const notes = pgTable("notes", { id: text("id").primaryKey(), orgId: text("org_id").notNull(), body: text("body") });
  const tags = pgTable("tags", {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    noteId: text("note_id"),
  });
  const shared = pgTable("shared", { id: text("id").primaryKey() });

  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: pg.Pool;
  let a: ReturnType<typeof open>;
  let nowhere: ReturnType<typeof open>;
  const open = (orgId: string | null) => scopeToOrg(drizzle({ client: pool }), orgId);

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = new pg.Pool({ connectionString: database.url });
    a = open("a");
    nowhere = open(null);
    await pool.query(
      `CREATE TABLE notes (id text PRIMARY KEY, org_id text NOT NULL, body text);
       CREATE TABLE tags (id text PRIMARY KEY, org_id text NOT NULL, note_id text);
       CREATE TABLE shared (id text PRIMARY KEY);
       INSERT INTO notes VALUES ('a1', 'a', 'x'), ('a2', 'a', 'y'), ('b1', 'b', 'x');
       -- A row that points across organisations, which a join must not follow.
       INSERT INTO tags VALUES ('t1', 'a', 'a1'), ('t2', 'a', 'b1'), ('t3', 'b', 'a1');
       INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
         SELECT id, id, id || '@example.com', true, now(), now() FROM unnest(ARRAY['ann', 'bea', 'cat']) AS id`,
    );
    await addOrg(pool, "a", ["ann", "cat"]);
    await addOrg(pool, "b", ["bea", "cat"]);
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it("limits reads, with and without a condition", async () => {
    expect(await a.select({ id: notes.id }).from(notes).orderBy(notes.id)).toEqual([{ id: "a1" }, { id: "a2" }]);
    expect(await a.select({ id: notes.id }).from(notes).where(eq(notes.body, "x"))).toEqual([{ id: "a1" }]);
    expect(await a.select().from(notes).where(eq(notes.id, "b1"))).toEqual([]);
    expect(await a.select({ n: count() }).from(notes)).toEqual([{ n: 2 }]);
  });

  it("limits both sides of a join, subqueries and unions", async () => {
    const inner = await a
      .select({ tag: tags.id, note: notes.id })
      .from(tags)
      .innerJoin(notes, eq(notes.id, tags.noteId));
    expect(inner).toEqual([{ tag: "t1", note: "a1" }]);
    const left = await a
      .select({ tag: tags.id, note: notes.id })
      .from(tags)
      .leftJoin(notes, eq(notes.id, tags.noteId))
      .orderBy(tags.id);
    expect(left).toEqual([
      { tag: "t1", note: "a1" },
      { tag: "t2", note: null },
    ]);
    const nested = a.select({ id: notes.id }).from(notes).as("nested");
    expect(await a.select().from(nested)).toHaveLength(2);
    const tagged = a.select({ id: tags.noteId }).from(tags);
    expect(await a.select({ id: notes.id }).from(notes).where(inArray(notes.id, tagged))).toEqual([{ id: "a1" }]);
    const union = a
      .select({ id: notes.id })
      .from(notes)
      .unionAll(a.select({ id: tags.id }).from(tags));
    expect(await union).toHaveLength(4);
  });

  it("limits writes and fills in the organisation", async () => {
    await a
      .update(notes)
      .set({ body: "changed" })
      .where(inArray(notes.id, ["a2", "b1"]));
    await a.delete(tags).where(inArray(tags.id, ["t2", "t3"]));
    // @ts-expect-error `Db`'s own types leave org_id out; drizzle's here do not.
    await a.insert(notes).values([{ id: "a3" }]);
    const { rows } = await pool.query("SELECT id, org_id, body FROM notes ORDER BY id");
    expect(rows).toEqual([
      { id: "a1", org_id: "a", body: "x" },
      { id: "a2", org_id: "a", body: "changed" },
      { id: "a3", org_id: "a", body: null },
      { id: "b1", org_id: "b", body: "x" },
    ]);
    expect((await pool.query("SELECT id FROM tags ORDER BY id")).rows).toEqual([{ id: "t1" }, { id: "t3" }]);
    expect(() => a.insert(notes).values({ id: "b2", orgId: "b" })).toThrow(/caller's organisation only/);
    expect(() => a.update(notes).set({ orgId: "b" })).toThrow(/cannot move/);
  });

  it("shows only the organisation's own members, and itself", async () => {
    const names = await a.select({ id: user.id }).from(user).orderBy(user.id);
    expect(names).toEqual([{ id: "ann" }, { id: "cat" }]);
    expect(await a.select({ id: user.id }).from(user).where(eq(user.id, "bea"))).toEqual([]);
    const joined = await a.select({ id: user.id }).from(member).innerJoin(user, eq(user.id, member.userId));
    expect(joined.map((row) => row.id).toSorted()).toEqual(["ann", "cat"]);
    expect(await a.select({ id: organisation.id }).from(organisation)).toEqual([{ id: "a" }]);
  });

  it("refuses what it cannot limit", async () => {
    expect(() => a.select().from(shared)).toThrow(/no org_id/);
    expect(() => a.select().from(session)).toThrow(/no org_id/);
    expect(() => a.insert(shared).values({ id: "x" })).toThrow(/no org_id/);
    expect(() => a.select().from(tags).rightJoin(notes, eq(notes.id, tags.noteId))).toThrow(/no rightJoin/);
    expect(() => a.select().from(tags).fullJoin(notes, eq(notes.id, tags.noteId))).toThrow(/no fullJoin/);
    expect(() => a.select().from(tags).innerJoin(shared, eq(shared.id, tags.id))).toThrow(/no org_id/);
    expect(() => nowhere.select().from(notes)).toThrow(/no organisation/);
    expect(() => nowhere.delete(notes)).toThrow(/no organisation/);
    expect(await nowhere.select().from(permission)).toEqual([]);
  });
});
