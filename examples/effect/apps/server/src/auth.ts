import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
// dstack:feature mcp
import { oauthProvider } from "@better-auth/oauth-provider";
import { jwt } from "better-auth/plugins/jwt";
// dstack:end mcp
// dstack:feature passkeys
import { passkey } from "@better-auth/passkey";
import { APP_NAME } from "./app-info.js";
// dstack:end passkeys
// dstack:feature email
import type { AuthEmails } from "./auth-email.js";
// dstack:end email
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";
import {
  account,
  jwks,
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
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

// dstack:feature email
/** Stands in for the sender in a test that makes its own `createAuth`. */
const noSender: AuthEmails = {
  resetPassword: () => Promise.reject(new Error("createAuth was given no way to send email")),
  verifyAddress: () => Promise.reject(new Error("createAuth was given no way to send email")),
};
// dstack:end email

export function createAuth(
  pool: pg.Pool,
  secret: string,
  baseURL: string,
  // dstack:feature email
  emails: AuthEmails = noSender,
  // dstack:end email
) {
  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle({ client: pool }), {
      provider: "pg",
      schema: {
        account,
        jwks,
        oauthAccessToken,
        oauthClient,
        oauthClientAssertion,
        oauthClientResource,
        oauthConsent,
        oauthRefreshToken,
        oauthResource,
        passkey: passkeyTable,
        rateLimit: authRateLimit,
        session,
        user,
        verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // dstack:feature email
      sendResetPassword: ({ user: person, token }) => emails.resetPassword(person, token),
      // Someone else may know the old password, and be signed in with it.
      revokeSessionsOnPasswordReset: true,
      // dstack:end email
    },
    // dstack:feature email
    // To refuse sign-in until the address is verified, add `requireEmailVerification: true` above.
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ user: person, url, token }) => emails.verifyAddress(person, url, token),
    },
    // Keeps only a hash of a reset link's token, so a copy of the database resets no password.
    verification: { storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed" } } },
    // dstack:end email
    // Per address and route: 100 calls in 10 seconds, and 3 for signing in or up. Kept in the
    // database, so servers share it. `clientAddress` says which address a request is from.
    rateLimit: { enabled: true, storage: "database" },
    plugins: [
      // Lets scripts send the session token as "Authorization: Bearer".
      bearer(),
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
