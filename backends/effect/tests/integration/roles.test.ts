import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actions } from "../../src/actions/index.js";
import { declaredPermissions, giveRole, syncAccess } from "../../src/core/access.js";
import { roles } from "../../src/roles.js";
// dstack:multi-tenant
import { addOrg } from "../support/access.js";
// dstack:end multi-tenant
import { temporaryDatabase } from "../support/database.js";
import { bootServer, post, type RunningServer, signUp } from "../support/server.js";

type Person = Awaited<ReturnType<typeof signUp>>;
const permissions = declaredPermissions(Object.values(actions));

describe("roles", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;
  let pool: pg.Pool;
  let admin: Person;
  let calls = 0;
  // dstack:multi-tenant
  let orgId = "";
  // dstack:end multi-tenant

  /** Runs an action as the person, with a fresh idempotency key. */
  const act = (person: Person, name: string, input: unknown) => {
    calls += 1;
    return post(`${server.url}/actions/${name}`, input, {
      authorization: person.authorization,
      "idempotency-key": `call-${calls}`,
    });
  };

  // dstack:single-tenant
  // const newcomer = () => signUp(server.url);
  // dstack:end single-tenant
  // dstack:multi-tenant
  /** Someone who has signed up and joined the organisation, and holds no role in it. */
  const newcomer = async () => {
    const person = await signUp(server.url);
    await addOrg(pool, orgId, [person.userId]);
    return person;
  };
  // dstack:end multi-tenant

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
    pool = new pg.Pool({ connectionString: database.url });
    admin = await signUp(server.url);
    // dstack:single-tenant
    // // As ADMIN_EMAIL does when the server starts.
    // await syncAccess(pool, { permissions, roles, adminEmail: admin.email.toUpperCase() });
    // dstack:end single-tenant
    // dstack:multi-tenant
    await post(
      `${server.url}/api/auth/organization/create`,
      { name: "Acme", slug: "acme" },
      { authorization: admin.authorization, origin: server.url },
    );
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM auth.organisation");
    orgId = rows[0]?.id ?? "";
    // dstack:end multi-tenant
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
      value: {
        roles: expect.arrayContaining([
          { name: "admin", description: expect.any(String), managed: true, permissions, holders: [admin.userId] },
          expect.objectContaining({ name: "member", managed: false, permissions: [] }),
          expect.objectContaining({
            name: "auditor",
            permissions: permissions.filter((name) => name.endsWith(".read")),
          }),
        ]),
        permissions,
      },
    });
  });

  it("lets an admin make a role and give it, with each change logged", async () => {
    const support = await newcomer();
    expect((await act(support, "errors.list", {})).status).toBe(403);

    const saved = await act(admin, "roles.save", { name: "support", permissions: ["errors.read"] });
    expect(saved).toMatchObject({ status: 200, body: { value: { name: "support", permissions: ["errors.read"] } } });
    expect((await act(admin, "roles.assign", { userId: support.userId, role: "support" })).status).toBe(200);
    expect((await act(support, "errors.list", {})).status).toBe(200);

    const changes = await pool.query<{ record_table: string; op: string; action: string }>(
      `SELECT c.record_table, c.op, a.action FROM dstack.change_log c
         JOIN dstack.action_log a ON a.id = c.action_log_id
        WHERE a.actor_id = $1 ORDER BY c.created_at, c.record_table`,
      [admin.userId],
    );
    expect(changes.rows).toEqual(
      expect.arrayContaining([
        { record_table: "dstack.role", op: "insert", action: "roles.save" },
        { record_table: "dstack.role_permission", op: "insert", action: "roles.save" },
        { record_table: "dstack.user_role", op: "insert", action: "roles.assign" },
      ]),
    );

    expect((await act(admin, "roles.unassign", { userId: support.userId, role: "support" })).body).toMatchObject({
      value: { removed: true },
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
    // dstack:multi-tenant
    expect(await giveRole(pool, person.email, "auditor", "acme")).toBe(person.userId);
    // dstack:end multi-tenant
    // dstack:single-tenant
    // expect(await giveRole(pool, person.email, "auditor")).toBe(person.userId);
    // dstack:end single-tenant
    expect((await act(person, "errors.list", {})).status).toBe(200);
    // dstack:multi-tenant
    await expect(giveRole(pool, "nobody@example.com", "auditor", "acme")).rejects.toThrow(/nobody@example.com/);
    // dstack:end multi-tenant
    // dstack:single-tenant
    // await expect(giveRole(pool, "nobody@example.com", "auditor")).rejects.toThrow(/nobody@example.com/);
    // dstack:end single-tenant
  });

  it("stops the deploy when the code drops a permission a role still holds", async () => {
    await act(admin, "roles.save", { name: "reader", permissions: ["errors.read"] });
    const without = permissions.filter((name) => name !== "errors.read");
    await expect(syncAccess(pool, { permissions: without, roles })).rejects.toThrow(
      /errors\.read: role auditor[\s\S]*errors\.read: role reader/,
    );
    // Nothing changed: the transaction rolled back.
    const still = await pool.query("SELECT 1 FROM dstack.permission WHERE name = 'errors.read'");
    expect(still.rows).toHaveLength(1);

    // A permission only the managed admin role holds simply goes, and comes back with the code.
    const onlyAdmin = permissions.filter((name) => name !== "roles.unassign");
    await syncAccess(pool, { permissions: onlyAdmin, roles });
    expect((await act(admin, "roles.unassign", { userId: admin.userId, role: "member" })).status).toBe(403);
    await syncAccess(pool, { permissions, roles });
    expect((await act(admin, "roles.unassign", { userId: admin.userId, role: "member" })).status).toBe(200);
  });
});
