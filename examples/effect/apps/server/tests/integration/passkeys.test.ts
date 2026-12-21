import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, type RunningServer, signUp } from "../support/server.js";
import { SoftwareAuthenticator } from "../support/webauthn.js";

const Options = z.object({ challenge: z.string(), user: z.object({ id: z.string() }).optional() });
const Session = z.object({ user: z.object({ id: z.string() }) });

/** The challenge cookie the server sets with a set of options, to send back with the answer. */
const challengeCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

describe("passkeys", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let server: RunningServer;

  beforeAll(async () => {
    database = await temporaryDatabase();
    server = await bootServer({ DATABASE_URL: database.url });
  }, 60_000);
  afterAll(async () => {
    server.signal("SIGKILL");
    await server.exited;
    await database.drop();
  });

  it("lets a person add a passkey and sign in with it later", async () => {
    const { userId, authorization } = await signUp(server.url);
    const authenticator = new SoftwareAuthenticator(server.url);
    const api = `${server.url}/api/auth/passkey`;

    const registerOptions = await fetch(`${api}/generate-register-options`, { headers: { authorization } });
    expect(registerOptions.status).toBe(200);
    const created = authenticator.create(Options.required().parse(await registerOptions.json()));
    const registered = await fetch(`${api}/verify-registration`, {
      method: "POST",
      headers: {
        authorization,
        origin: server.url,
        "content-type": "application/json",
        cookie: challengeCookie(registerOptions),
      },
      body: JSON.stringify({ response: created, name: "Test laptop" }),
    });
    expect(registered.status, await registered.clone().text()).toBe(200);

    // Later, with no session: the passkey alone signs the person in.
    const signInOptions = await fetch(`${api}/generate-authenticate-options`);
    expect(signInOptions.status).toBe(200);
    const answer = authenticator.get(Options.parse(await signInOptions.json()));
    const signedIn = await fetch(`${api}/verify-authentication`, {
      method: "POST",
      headers: { origin: server.url, "content-type": "application/json", cookie: challengeCookie(signInOptions) },
      body: JSON.stringify({ response: answer }),
    });
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    const token = signedIn.headers.get("set-auth-token");
    expect(token).toBeTruthy();

    const session = await fetch(`${server.url}/api/auth/get-session`, {
      headers: { authorization: `Bearer ${token ?? ""}` },
    });
    expect(Session.parse(await session.json()).user.id).toBe(userId);
  });

  it("refuses an answer signed by a key the server has never seen", async () => {
    await signUp(server.url);
    const stranger = new SoftwareAuthenticator(server.url);
    stranger.create({ challenge: "unused", user: { id: "someone" } });
    const options = await fetch(`${server.url}/api/auth/passkey/generate-authenticate-options`);
    const refused = await fetch(`${server.url}/api/auth/passkey/verify-authentication`, {
      method: "POST",
      headers: { origin: server.url, "content-type": "application/json", cookie: challengeCookie(options) },
      body: JSON.stringify({ response: stranger.get(Options.parse(await options.json())) }),
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.headers.get("set-auth-token")).toBeNull();
  });
});
