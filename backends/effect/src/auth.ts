import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
// dstack:multi-tenant
import { organization } from "better-auth/plugins/organization";
import { CLOSED_AUTH_PATHS, organisationOptions } from "./core/tenancy.js";
import { roles } from "./roles.js";
// dstack:end multi-tenant
// dstack:feature mcp
import { oauthProvider } from "@better-auth/oauth-provider";
import { jwt } from "better-auth/plugins/jwt";
// dstack:end mcp
// dstack:feature passkeys
import { passkey } from "@better-auth/passkey";
import { APP_NAME } from "./app-info.js";
// dstack:end passkeys
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";
import {
  account,
  // dstack:multi-tenant
  invitation,
  // dstack:end multi-tenant
  jwks,
  // dstack:multi-tenant
  member,
  // dstack:end multi-tenant
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
  // dstack:multi-tenant
  organisation,
  // dstack:end multi-tenant
  passkey as passkeyTable,
  authRateLimit,
  session,
  user,
  verification,
} from "./db/platform-schema.js";

// dstack:feature mcp
/** MCP clients sign in with OAuth and call /mcp with an access token for it (surfaces/mcp-auth.ts). */
export const mcpResource = (baseURL: string) => `${new URL(baseURL).origin}/mcp`;

/** Options for better-auth's OAuth provider. */
export function mcpOAuthOptions(baseURL: string) {
  const resource = mcpResource(baseURL);
  return {
    loginPage: "/oauth/sign-in",
    consentPage: "/oauth/consent",
    // MCP clients register themselves, and are public clients that prove themselves with PKCE.
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    validAudiences: [resource],
    resources: [resource],
    clientRegistrationDefaultResources: [resource],
  };
}
// dstack:end mcp

export function createAuth(pool: pg.Pool, secret: string, baseURL: string) {
  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle({ client: pool }), {
      provider: "pg",
      schema: {
        account,
        // dstack:multi-tenant
        invitation,
        // dstack:end multi-tenant
        jwks,
        // dstack:multi-tenant
        member,
        // dstack:end multi-tenant
        oauthAccessToken,
        oauthClient,
        oauthClientAssertion,
        oauthClientResource,
        oauthConsent,
        oauthRefreshToken,
        oauthResource,
        // dstack:multi-tenant
        organisation,
        // dstack:end multi-tenant
        passkey: passkeyTable,
        rateLimit: authRateLimit,
        session,
        user,
        verification,
      },
    }),
    emailAndPassword: { enabled: true },
    // Per address and route: 100 calls in 10 seconds, and 3 for signing in or up. Kept in the
    // database, so servers share it. `clientAddress` says which address a request is from.
    rateLimit: { enabled: true, storage: "database" },
    // dstack:multi-tenant
    disabledPaths: CLOSED_AUTH_PATHS,
    // dstack:end multi-tenant
    plugins: [
      // Lets scripts send the session token as "Authorization: Bearer".
      bearer(),
      // dstack:multi-tenant
      // Organisations, members, invitations and which organisation a session is in.
      organization(organisationOptions(pool, roles)),
      // dstack:end multi-tenant
      // dstack:feature mcp
      // MCP clients sign in with OAuth and call /mcp with an access token (surfaces/mcp-auth.ts).
      jwt(),
      oauthProvider(mcpOAuthOptions(baseURL)),
      // dstack:end mcp
      // dstack:feature passkeys
      // Passkeys for the site at baseURL. A web app on another origin is listed in PASSKEY_ORIGINS.
      passkey({
        rpName: APP_NAME,
        rpID: new URL(baseURL).hostname,
        origin: [baseURL, ...(process.env.PASSKEY_ORIGINS?.split(",").filter(Boolean) ?? [])],
      }),
      // dstack:end passkeys
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
