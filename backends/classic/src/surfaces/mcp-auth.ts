import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { APP_NAME } from "../app-info.js";
import { type Auth, mcpResource } from "../auth.js";
import { type ActorOptions, resolveActor } from "./actor.js";

/**
 * MCP clients sign in with OAuth 2.1, as the MCP authorization spec describes: /mcp answers 401
 * with where to find its metadata, the client registers itself and sends the person through the
 * sign-in and consent pages here, and then calls /mcp with an access token for it. The provider's
 * options are in auth.ts.
 */

const bearerToken = (headers: Headers) => /^Bearer\s+(.+)$/i.exec(headers.get("authorization") ?? "")?.[1];

/**
 * The person calling /mcp: from an OAuth access token issued for /mcp, or, as before, from a
 * session (cookie or session token). Permissions are the person's own either way.
 */
export async function resolveMcpActor(headers: Headers, options: ActorOptions): Promise<string | null> {
  const token = bearerToken(headers);
  // Access tokens are JWTs. Session tokens are opaque and go through the session check.
  if (token && token.split(".").length === 3) {
    const baseURL = options.auth.options.baseURL;
    try {
      const payload = await oauthProviderResourceClient(options.auth)
        .getActions()
        .verifyBearerToken(token, { verifyOptions: { audience: mcpResource(baseURL), issuer: `${baseURL}/api/auth` } });
      return typeof payload.sub === "string" ? payload.sub : null;
    } catch {
      return null;
    }
  }
  return resolveActor(headers, options);
}

/** The answer to a request without a valid sign-in, pointing the client at the metadata. */
export function mcpUnauthorized(auth: Auth): Response {
  const origin = new URL(auth.options.baseURL).origin;
  return new Response(JSON.stringify({ error: "invalid_token", error_description: "Sign in to use this server" }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    },
  });
}

const page = (title: string, body: string, script: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ${APP_NAME}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 22rem; margin: 4rem auto; padding: 0 1rem; }
  label, input, button { display: block; width: 100%; box-sizing: border-box; }
  input { margin: 0.25rem 0 1rem; padding: 0.5rem; }
  button { padding: 0.6rem; margin-top: 0.5rem; cursor: pointer; }
  #error { color: #b00020; }
</style>
</head>
<body>
${body}
<p id="error" role="alert"></p>
<script>
const params = new URLSearchParams(location.search);
const fail = (message) => { document.getElementById("error").textContent = message; };
${script}
</script>
</body>
</html>`;

const signInPage = page(
  "Sign in",
  `<h1>Sign in</h1>
<form id="form">
  <label>Email <input name="email" type="email" autocomplete="username" required></label>
  <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
  <button>Sign in</button>
</form>`,
  `document.getElementById("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const response = await fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
  });
  if (!response.ok) return fail("That email and password did not match.");
  // Signed in: carry on with the authorization request this page was sent with.
  location.href = "/api/auth/oauth2/authorize" + location.search;
});`,
);

const consentPage = page(
  "Allow access",
  `<h1>Allow access?</h1>
<p><strong id="client">An application</strong> wants to use ${APP_NAME} as you, with your permissions.</p>
<p>Scopes: <span id="scopes"></span></p>
<button id="allow">Allow</button>
<button id="deny">Deny</button>`,
  `document.getElementById("scopes").textContent = params.get("scope") || "none";
fetch("/api/auth/oauth2/public-client?client_id=" + encodeURIComponent(params.get("client_id") || ""))
  .then((response) => (response.ok ? response.json() : null))
  .then((client) => { if (client && client.client_name) document.getElementById("client").textContent = client.client_name; })
  .catch(() => {});
const decide = async (accept) => {
  const response = await fetch("/api/auth/oauth2/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accept, oauth_query: location.search.slice(1) }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || !body.url) return fail("Something went wrong. Start again from your application.");
  location.href = body.url;
};
document.getElementById("allow").addEventListener("click", () => decide(true));
document.getElementById("deny").addEventListener("click", () => decide(false));`,
);

const html = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** The GET routes MCP sign-in needs. Returns null for any other request. */
export async function mcpAuthRoutes(auth: Auth, request: Request): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const baseURL = auth.options.baseURL;
  switch (pathname) {
    case "/.well-known/oauth-protected-resource":
    case "/.well-known/oauth-protected-resource/mcp":
      return Response.json({
        resource: mcpResource(baseURL),
        authorization_servers: [`${baseURL}/api/auth`],
        bearer_methods_supported: ["header"],
        resource_name: APP_NAME,
      });
    // RFC 8414 puts the issuer's path after the well-known name; some clients look at the root.
    case "/.well-known/oauth-authorization-server":
    case "/.well-known/oauth-authorization-server/api/auth":
      return oauthProviderAuthServerMetadata(auth)(request);
    case "/.well-known/openid-configuration":
    case "/.well-known/openid-configuration/api/auth":
    case "/api/auth/.well-known/openid-configuration":
      return oauthProviderOpenIdConfigMetadata(auth)(request);
    case "/oauth/sign-in":
      return html(signInPage);
    case "/oauth/consent":
      return html(consentPage);
    default:
      return null;
  }
}
