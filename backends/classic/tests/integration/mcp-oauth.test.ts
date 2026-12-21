import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { grantPermission } from "../support/access.js";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, type RunningServer, signUp } from "../support/server.js";

const REDIRECT = "http://127.0.0.1:9/callback";

const json = async (response: Response): Promise<Record<string, unknown>> => {
  const body: unknown = await response.json();
  if (!body || typeof body !== "object") throw new Error(`expected a JSON object, got ${String(body)}`);
  return Object.fromEntries(Object.entries(body));
};

/** Where better-auth sends the person next: a redirect, or the same address as JSON, depending on the request. */
async function nextAddress(response: Response): Promise<string> {
  return response.headers.get("location") ?? String((await json(response)).url);
}

describe("MCP sign-in with OAuth", () => {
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

  /** Everything an MCP client and its user do, without a browser: returns an access token for /mcp. */
  async function signInThroughOAuth(authorization: string): Promise<string> {
    // The client finds the authorization server from /mcp's 401.
    const challenge = await fetch(`${server.url}/mcp`, { method: "POST" });
    expect(challenge.status).toBe(401);
    const resourceMetadataUrl = /resource_metadata="([^"]+)"/.exec(
      challenge.headers.get("www-authenticate") ?? "",
    )?.[1];
    const resource = await json(await fetch(resourceMetadataUrl ?? ""));
    const issuers = resource.authorization_servers;
    const issuer = Array.isArray(issuers) ? String(issuers[0]) : "";
    const metadata = await json(
      await fetch(`${new URL(issuer).origin}/.well-known/oauth-authorization-server/api/auth`),
    );

    // It registers itself, as a native app with a loopback redirect.
    const registered = await json(
      await fetch(String(metadata.registration_endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Test MCP client",
          redirect_uris: [REDIRECT],
          token_endpoint_auth_method: "none",
          application_type: "native",
        }),
      }),
    );
    const clientId = String(registered.client_id);

    // The person, already signed in, is asked to allow access, and allows it.
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT,
      scope: "openid offline_access",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: "state-1",
      resource: String(resource.resource),
    });
    const authorize = await fetch(`${String(metadata.authorization_endpoint)}?${query.toString()}`, {
      headers: { authorization },
      redirect: "manual",
    });
    const consentUrl = new URL(await nextAddress(authorize), server.url);
    expect(consentUrl.pathname).toBe("/oauth/consent");
    expect((await fetch(consentUrl)).headers.get("content-type")).toContain("text/html");
    const consent = await fetch(`${server.url}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization, origin: server.url },
      body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) }),
      // The answer sends the person on to the client's own address, which nothing listens on here.
      redirect: "manual",
    });
    const code = new URL(await nextAddress(consent)).searchParams.get("code") ?? "";

    // The client exchanges the code for tokens.
    const tokens = await json(
      await fetch(String(metadata.token_endpoint), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT,
          client_id: clientId,
          code_verifier: verifier,
          resource: String(resource.resource),
        }),
      }),
    );
    return String(tokens.access_token);
  }

  const callTool = async (accessToken: string, name: string) => {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
      }),
    );
    try {
      return JSON.stringify(await client.callTool({ name, arguments: {} }));
    } finally {
      await client.close();
    }
  };

  it("lets a client sign in and act as the person, with the person's permissions", async () => {
    const person = await signUp(server.url);
    const accessToken = await signInThroughOAuth(person.authorization);
    expect(accessToken.split(".")).toHaveLength(3);

    expect(await callTool(accessToken, "errors.list")).toContain("forbidden");
    await grantPermission(pool, person.userId, "errors.read");
    expect(await callTool(accessToken, "errors.list")).toContain("occurrences");
  });

  it("refuses a token that is not one of its own", async () => {
    const forged = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from('{"sub":"x"}').toString("base64url")}.`;
    const response = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${forged}x`, "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("serves the sign-in page", async () => {
    const response = await fetch(`${server.url}/oauth/sign-in`);
    expect(await response.text()).toContain("/api/auth/sign-in/email");
  });
});
