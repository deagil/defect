import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actions } from "../../src/actions/index.js";
// defect:single-tenant
// import { createAuth } from "../../src/auth.js";
// defect:end single-tenant
import { declaredPermissions, giveRole, syncAccess } from "../../src/core/access.js";
import { roles } from "../../src/roles.js";
// defect:multi-tenant
import { addOrg } from "../support/access.js";
import { post } from "../support/server.js";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";
import { bootServer, callAction, type RunningServer, signUp } from "../support/server.js";

type Person = Awaited<ReturnType<typeof signUp>>;
const permissions = declaredPermissions(Object.values(actions));

describe("roles", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;
  let pool: pg.Pool;
  let admin: Person;
  let calls = 0;
  // defect:multi-tenant
  let orgId = "";
  // defect:end multi-tenant

  /** Runs an action as the person, with a fresh idempotency key. */
  const act = (person: Person, name: string, input: object) => {
    calls += 1;
    return callAction(server.url, name, input, {
      authorization: person.authorization,
      "idempotency-key": `call-${calls}`,
    });
  };

  // defect:single-tenant
  // const newcomer = () => signUp(server.url);
  // defect:end single-tenant
  // defect:multi-tenant
  /** Someone who has signed up and joined the organisation, and holds no role in it. */
  const newcomer = async () => {
    const person = await signUp(server.url);
    await addOrg(pool, orgId, [person.userId]);
    return person;
  };
  // defect:end multi-tenant

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
    pool = new pg.Pool({ connectionString: database.url });
    admin = await signUp(server.url);
    // defect:single-tenant
    // // As ADMIN_EMAIL does when the server starts.
    // await syncAccess(pool, { permissions, roles, adminEmail: admin.email.toUpperCase() });
    // defect:end single-tenant
    // defect:multi-tenant
    await post(
      `${server.url}/api/auth/organization/create`,
      { name: "Acme", slug: "acme" },
      { authorization: admin.authorization, origin: server.url },
    );
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM auth.organisation");
    orgId = rows[0]?.id ?? "";
    // defect:end multi-tenant
  }, 60_000);
  afterAll(async () => {
    await pool.end();
    server.signal("SIGKILL");
    await server.exited;
    await database.drop();
  });

  it("starts with the roles from the code, admin holding every permission", async () => {
    const listed = await act(admin, "roles.list", {});
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({
      roles: expect.arrayContaining([
        { name: "admin", description: expect.any(String), managed: true, permissions, holders: [admin.userId] },
        expect.objectContaining({ name: "member", managed: false, permissions: [] }),
        expect.objectContaining({
          name: "auditor",
          permissions: permissions.filter((name) => name.endsWith(".read")),
        }),
      ]),
      permissions,
    });
  });

  it("lets an admin make a role and give it, with each change logged", async () => {
    const support = await newcomer();
    expect((await act(support, "errors.list", {})).status).toBe(403);

    const saved = await act(admin, "roles.save", { name: "support", permissions: ["errors.read"] });
    expect(saved).toMatchObject({ status: 200, body: { name: "support", permissions: ["errors.read"] } });
    expect((await act(admin, "roles.assign", { userId: support.userId, role: "support" })).status).toBe(200);
    expect((await act(support, "errors.list", {})).status).toBe(200);

    const changes = await pool.query<{ record_table: string; op: string; action: string }>(
      `SELECT c.record_table, c.op, a.action FROM defect.change_log c
         JOIN defect.action_log a ON a.id = c.action_log_id
        WHERE a.actor_id = $1 ORDER BY c.created_at, c.record_table`,
      [admin.userId],
    );
    expect(changes.rows).toEqual(
      expect.arrayContaining([
        { record_table: "defect.role", op: "insert", action: "roles.save" },
        { record_table: "defect.role_permission", op: "insert", action: "roles.save" },
        { record_table: "defect.user_role", op: "insert", action: "roles.assign" },
      ]),
    );

    expect((await act(admin, "roles.unassign", { userId: support.userId, role: "support" })).body).toMatchObject({
      removed: true,
    });
    expect((await act(support, "errors.list", {})).status).toBe(403);
  });

  it("refuses to let anyone give out a permission they do not hold", async () => {
    const manager = await newcomer();
    await act(admin, "roles.save", { name: "manager", permissions: ["roles.write", "roles.assign"] });
    await act(admin, "roles.assign", { userId: manager.userId, role: "manager" });

    const widened = await act(manager, "roles.save", { name: "manager", permissions: ["roles.write", "errors.read"] });
    expect(widened.body).toMatchObject({ error: { code: "forbidden" } });
    const sneaky = await act(manager, "roles.save", { name: "sneaky", permissions: ["errors.read"] });
    expect(sneaky.body).toMatchObject({ error: { code: "forbidden" } });
    const promoted = await act(manager, "roles.assign", { userId: manager.userId, role: "admin" });
    expect(promoted.body).toMatchObject({ error: { code: "forbidden" } });

    // Within what they hold, they can.
    const narrow = await act(manager, "roles.save", { name: "helper", permissions: ["roles.assign"] });
    expect(narrow.status).toBe(200);
  });

  it("keeps the admin role as the code says, and keeps one admin", async () => {
    const edited = await act(admin, "roles.save", { name: "admin", permissions: [] });
    expect(edited.body).toMatchObject({ error: { code: "conflict" } });
    const unknown = await act(admin, "roles.save", { name: "odd", permissions: ["no.such"] });
    expect(unknown.body).toMatchObject({ error: { code: "invalid_input" } });
    const lastAdmin = await act(admin, "roles.unassign", { userId: admin.userId, role: "admin" });
    expect(lastAdmin.body).toMatchObject({ error: { code: "conflict" } });
  });

  it("gives a role from the grant script's helper", async () => {
    const person = await newcomer();
    // defect:multi-tenant
    expect(await giveRole(pool, person.email, "auditor", "acme")).toBe(person.userId);
    // defect:end multi-tenant
    // defect:single-tenant
    // expect(await giveRole(pool, person.email, "auditor")).toBe(person.userId);
    // defect:end single-tenant
    expect((await act(person, "errors.list", {})).status).toBe(200);
    // defect:multi-tenant
    await expect(giveRole(pool, "nobody@example.com", "auditor", "acme")).rejects.toThrow(/nobody@example.com/);
    // defect:end multi-tenant
    // defect:single-tenant
    // await expect(giveRole(pool, "nobody@example.com", "auditor")).rejects.toThrow(/nobody@example.com/);
    // defect:end single-tenant
  });

  // defect:single-tenant
  // it("gives new people the roles the code says, once", async () => {
  //   const everyone = roles.map((seed) => ({ ...seed, givenOnSignUp: true }));
  //   await expect(syncAccess(pool, { permissions, roles: everyone })).rejects.toThrow(/admin holds every/);
  //   const auditor = roles.find((seed) => seed.name === "auditor");
  //   if (!auditor) throw new Error("there is no auditor role");
  //   const before = await newcomer();
  //   auditor.givenOnSignUp = true;
  //   try {
  //     const auth = createAuth(pool, "x".repeat(32), "http://localhost");
  //     const email = "joins@example.com";
  //     const { user } = await auth.api.signUpEmail({ body: { email, name: "Joins", password: "long enough 1" } });
  //     const held = async (userId: string) => {
  //       const sql = "SELECT r.name FROM defect.user_role u JOIN defect.role r ON r.id = u.role_id WHERE u.user_id = $1";
  //       return (await pool.query<{ name: string }>(sql, [userId])).rows.map((row) => row.name);
  //     };
  //     expect(await held(user.id)).toEqual(["auditor"]);
  //     expect(await held(before.userId)).toEqual([]);
  //     // An admin can take it away, and a restart does not bring it back.
  //     expect((await act(admin, "roles.unassign", { userId: user.id, role: "auditor" })).status).toBe(200);
  //     await syncAccess(pool, { permissions, roles });
  //     expect(await held(user.id)).toEqual([]);
  //   } finally {
  //     delete auditor.givenOnSignUp;
  //   }
  // });
  // defect:end single-tenant

  it("stops the deploy when the code drops a permission a role still holds", async () => {
    await act(admin, "roles.save", { name: "reader", permissions: ["errors.read"] });
    const without = permissions.filter((name) => name !== "errors.read");
    await expect(syncAccess(pool, { permissions: without, roles })).rejects.toThrow(
      /errors\.read: role auditor[\s\S]*errors\.read: role reader/,
    );
    // Nothing changed: the transaction rolled back.
    const still = await pool.query("SELECT 1 FROM defect.permission WHERE name = 'errors.read'");
    expect(still.rows).toHaveLength(1);

    // A permission only the managed admin role holds simply goes, and comes back with the code.
    const onlyAdmin = permissions.filter((name) => name !== "roles.unassign");
    await syncAccess(pool, { permissions: onlyAdmin, roles });
    expect((await act(admin, "roles.unassign", { userId: admin.userId, role: "member" })).status).toBe(403);
    await syncAccess(pool, { permissions, roles });
    expect((await act(admin, "roles.unassign", { userId: admin.userId, role: "member" })).status).toBe(200);
  });
});
