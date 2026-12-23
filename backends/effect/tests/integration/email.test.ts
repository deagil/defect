import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// defect:multi-tenant
import { z } from "zod";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";
import { attemptsFor, codeFor, inbox, linkFor, scriptReplies, waitUntil } from "../support/email-provider.js";
// defect:multi-tenant
import { callAction } from "../support/server.js";
// defect:end multi-tenant
import { bootServer, fromNewAddress, post, type RunningServer, signUp } from "../support/server.js";

const NEW_PASSWORD = "another-long-password";

/** Six digits that are not these. */
const notThis = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("email", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;
  let pool: pg.Pool;

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
    pool = new pg.Pool({ connectionString: database.url });
  }, 60_000);
  afterAll(async () => {
    await pool.end();
    server.signal("SIGKILL");
    await server.exited;
    await database.drop();
  });

  const auth = (path: string, body: object, headers: Record<string, string> = {}) =>
    post(`${server.url}/api/auth/${path}`, body, { origin: server.url, ...fromNewAddress(), ...headers });
  const signIn = async (email: string, password: string) => (await auth("sign-in/email", { email, password })).status;
  const askForReset = async (email: string) => {
    expect((await auth("request-password-reset", { email })).status).toBe(200);
    const link = await linkFor(email, "Reset your");
    return { link, token: new URLSearchParams(link.hash.slice(1)).get("token") ?? "" };
  };
  const session = async (authorization: string) => {
    const response = await fetch(`${server.url}/api/auth/get-session`, { headers: { authorization } });
    return response.text();
  };
  const verified = async (email: string) => {
    const { rows } = await pool.query<{ email_verified: boolean }>(
      `SELECT email_verified FROM auth."user" WHERE email = $1`,
      [email],
    );
    return rows[0]?.email_verified;
  };

  /** Everything the database holds, as text. */
  const everythingStored = async () => {
    const { rows: tables } = await pool.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
        WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
    );
    const dumps = await Promise.all(
      tables.map(({ name }) => pool.query<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM ${name} t`)),
    );
    return dumps.flatMap(({ rows }) => rows.map(({ row }) => row)).join("\n");
  };

  it("resets a password, once, and signs everyone out", async () => {
    const person = await signUp(server.url);
    const { link, token } = await askForReset(person.email);
    // After the #, so that no server or proxy on the way logs it.
    expect(`${link.origin}${link.pathname}${link.search}`).toBe(`${server.url}/reset-password`);
    expect(await session(person.authorization)).toContain(person.email);

    expect((await auth("reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(200);
    expect(await session(person.authorization)).not.toContain(person.email);
    expect(await signIn(person.email, "a-long-password")).toBe(401);
    expect(await signIn(person.email, NEW_PASSWORD)).toBe(200);
    expect((await auth("reset-password", { token, newPassword: "a-third-password" })).status).toBe(400);
  });

  it("answers the same about an address nobody has, and sends nothing", async () => {
    const person = await signUp(server.url);
    const known = await auth("request-password-reset", { email: person.email });
    const email = `${crypto.randomUUID()}@example.com`;
    expect(await auth("request-password-reset", { email })).toEqual(known);
    await linkFor(person.email, "Reset your");
    expect(attemptsFor(email)).toBe(0);
  });

  it("sends one address no more than five in an hour, whoever asks, without saying so", async () => {
    const person = await signUp(server.url);
    await linkFor(person.email, "Confirm your email");
    const answers = await Promise.all(
      Array.from({ length: 7 }, () => auth("request-password-reset", { email: person.email })),
    );
    expect(new Set(answers.map(({ status, body }) => JSON.stringify([status, body]))).size).toBe(1);
    await waitUntil(() => attemptsFor(person.email) === 6);
    const { rows } = await pool.query("SELECT 1 FROM defect.rate_limits WHERE key LIKE '%' || $1 || '%'", [
      person.email,
    ]);
    expect(rows).toHaveLength(0);
    expect(server.output()).toMatch(/too many to one address/);
  });

  it("verifies an address when its link is opened", async () => {
    const { email } = await signUp(server.url);
    const link = await linkFor(email, "Confirm your email");
    expect(await verified(email)).toBe(false);
    const response = await fetch(link, { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    expect(await verified(email)).toBe(true);
  });

  const askForCode = async (email: string) => {
    expect((await auth("email-otp/send-verification-otp", { email, type: "sign-in" })).status).toBe(200);
    return codeFor(email);
  };
  const useCode = async (email: string, otp: string) => (await auth("sign-in/email-otp", { email, otp })).status;

  it("signs someone new in with a code, once, and knows the address is theirs", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    const code = await askForCode(email);
    expect(inbox(email)[0]?.subject).not.toContain(code);
    const { rows } = await pool.query<{ value: string }>(
      "SELECT value FROM auth.verification WHERE identifier LIKE $1",
      [`%${email}`],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.value).not.toContain(code);

    expect(await useCode(email, notThis(code))).toBe(400);
    expect(await useCode(email, code)).toBe(200);
    expect(await verified(email)).toBe(true);
    expect(await useCode(email, code)).toBe(400);
  });

  it("takes three wrong codes, and then not the right one", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    const code = await askForCode(email);
    for (let attempt = 0; attempt < 3; attempt += 1) expect(await useCode(email, notThis(code))).toBe(400);
    expect(await useCode(email, code)).not.toBe(200);
  });

  it("sends one address ten codes in an hour, and makes none that it does not send", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    const ask = () => auth("email-otp/send-verification-otp", { email, type: "sign-in" });
    const stored = async () =>
      (await pool.query("SELECT 1 FROM auth.verification WHERE identifier LIKE $1", [`%${email}`])).rowCount;
    for (let time = 0; time < 10; time += 1) expect((await ask()).status).toBe(200);
    expect(await stored()).toBe(1);
    expect((await ask()).status).toBe(200);
    expect(await stored()).toBe(0);
    await waitUntil(() => attemptsFor(email) === 10);
  });

  it("throws out a password that someone else may have set for the address", async () => {
    const before = await signUp(server.url);
    expect(await useCode(before.email, await askForCode(before.email))).toBe(200);
    expect(await signIn(before.email, "a-long-password")).toBe(401);
    expect(await session(before.authorization)).not.toContain(before.email);
  });

  it("uses codes for signing in only", async () => {
    const { email } = await signUp(server.url);
    for (const path of ["request-password-reset", "reset-password", "verify-email", "check-verification-otp"]) {
      expect((await fetch(`${server.url}/api/auth/email-otp/${path}`, { method: "POST" })).status).toBe(404);
    }
    await linkFor(email, "Confirm your email");
    await auth("email-otp/send-verification-otp", { email, type: "forget-password" });
    expect(await askForCode(email)).toMatch(/^\d{6}$/);
    expect(attemptsFor(email)).toBe(2);
  });
  // defect:multi-tenant

  it("invites someone who has no account yet, and lets only that address accept", async () => {
    const admin = await signUp(server.url);
    const created = await auth(
      "organization/create",
      { name: "Acme <b>", slug: "acme" },
      { authorization: admin.authorization },
    );
    expect(created.status).toBe(200);
    const email = `${crypto.randomUUID()}@example.com`;
    const headers = { authorization: admin.authorization, "idempotency-key": "invite" };
    const invited = await callAction(server.url, "org.invite", { email }, headers);
    expect(invited.status).toBe(200);

    const link = await linkFor(email, "Join Acme <b>");
    expect(inbox(email)[0]?.html).toContain("Acme &lt;b&gt;");
    expect(`${link.origin}${link.pathname}${link.search}`).toBe(`${server.url}/accept-invitation`);
    const invitationId = new URLSearchParams(link.hash.slice(1)).get("id");

    const account = await auth("sign-up/email", { email, password: NEW_PASSWORD, name: "New" });
    const { token } = z.object({ token: z.string() }).parse(account.body);
    const accept = () => auth("organization/accept-invitation", { invitationId }, { authorization: `Bearer ${token}` });
    // Knowing the id is not enough: anyone could have signed up with this address.
    expect((await accept()).status).toBe(403);
    await fetch(await linkFor(email, "Confirm your email"), { redirect: "manual" });
    expect((await accept()).status).toBe(200);
  });
  // defect:end multi-tenant

  describe("while the provider is down, and then loses an answer", () => {
    let email = "";
    let token = "";
    let before = 0;
    // The step waits a second before it tries again, and then two.
    beforeAll(async () => {
      ({ email } = await signUp(server.url));
      await linkFor(email, "Confirm your email");
      before = attemptsFor(email);
      scriptReplies(email, "be down", "lose the answer");
      ({ token } = await askForReset(email));
      await waitUntil(() => attemptsFor(email) - before === 3);
    }, 30_000);

    it("sends one email, whose link works", async () => {
      expect(inbox(email).filter(({ subject }) => subject.startsWith("Reset"))).toHaveLength(1);
      expect((await auth("reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(200);
    });
  });

  it("does not try again when the provider refuses the address, and says so without repeating it", async () => {
    const person = await signUp(server.url);
    await linkFor(person.email, "Confirm your email");
    const before = attemptsFor(person.email);
    scriptReplies(person.email, "refuse");
    await auth("request-password-reset", { email: person.email });
    await expect.poll(server.output, { timeout: 4000 }).toMatch(/an email was not sent.*validation_error/);
    expect(attemptsFor(person.email) - before).toBe(1);
    expect(server.output()).not.toContain(person.email);
  });

  it("keeps links out of the logs and the whole database", async () => {
    const person = await signUp(server.url);
    const verify = (await linkFor(person.email, "Confirm your email")).searchParams.get("token") ?? "";
    const { token } = await askForReset(person.email);
    const stored = await everythingStored();
    // The run is there, so its input was looked at.
    expect(stored).toContain("reset-password:");
    for (const secret of [token, verify]) {
      expect(secret.length).toBeGreaterThan(20);
      expect(stored).not.toContain(secret);
      expect(server.output()).not.toContain(secret);
    }
  });
});

describe("a server with no email provider", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let stopped = "";
  beforeAll(async () => {
    database = await temporaryDatabase();
    const boot = bootServer({ DATABASE_URL: database.url, RESEND_API_KEY: "" });
    stopped = await boot.then(
      () => "it started",
      (error: unknown) => String(error),
    );
  }, 30_000);
  afterAll(() => database.drop());

  it("does not start outside development, and names the setting", () => {
    expect(stopped).toMatch(/RESEND_API_KEY is required/);
  });
});
