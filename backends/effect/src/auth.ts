import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
// defect:multi-tenant
import { organization } from "better-auth/plugins/organization";
import { CLOSED_AUTH_PATHS, organisationOptions } from "./core/tenancy.js";
import { roles } from "./roles.js";
// defect:end multi-tenant
// defect:single-tenant
// import { giveSignUpRoles } from "./core/access.js";
// import { reportError } from "./core/errors.js";
// import { roles } from "./roles.js";
// defect:end single-tenant
// defect:feature mcp
import { oauthProvider } from "@better-auth/oauth-provider";
import { jwt } from "better-auth/plugins/jwt";
// defect:end mcp
// defect:feature passkeys
import { passkey } from "@better-auth/passkey";
import { APP_NAME } from "./app-info.js";
// defect:end passkeys
// defect:feature email
import { emailOTP } from "better-auth/plugins/email-otp";
import { type AuthEmails, CLOSED_CODE_PATHS } from "./auth-email.js";
// defect:end email
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";
import {
  account,
  // defect:multi-tenant
  invitation,
  // defect:end multi-tenant
  jwks,
  // defect:multi-tenant
  member,
  // defect:end multi-tenant
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
  // defect:multi-tenant
  organisation,
  // defect:end multi-tenant
  passkey as passkeyTable,
  authRateLimit,
  session,
  user,
  verification,
} from "./db/platform-schema.js";

// defect:feature mcp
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
// defect:end mcp

// defect:feature email
/** Stands in for the sender in a test that makes its own `createAuth`. */
const noSender: AuthEmails = {
  resetPassword: () => Promise.reject(new Error("createAuth was given no way to send email")),
  verifyAddress: () => Promise.reject(new Error("createAuth was given no way to send email")),
  signInCode: () => Promise.reject(new Error("createAuth was given no way to send email")),
};
// defect:end email

export function createAuth(
  pool: pg.Pool,
  secret: string,
  baseURL: string,
  // defect:feature email
  emails: AuthEmails = noSender,
  // defect:end email
) {
  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle({ client: pool }), {
      provider: "pg",
      schema: {
        account,
        // defect:multi-tenant
        invitation,
        // defect:end multi-tenant
        jwks,
        // defect:multi-tenant
        member,
        // defect:end multi-tenant
        oauthAccessToken,
        oauthClient,
        oauthClientAssertion,
        oauthClientResource,
        oauthConsent,
        oauthRefreshToken,
        oauthResource,
        // defect:multi-tenant
        organisation,
        // defect:end multi-tenant
        passkey: passkeyTable,
        rateLimit: authRateLimit,
        session,
        user,
        verification,
      },
    }),
    // defect:single-tenant
    // databaseHooks: {
    //   user: {
    //     create: {
    //       // However they sign up: with a password, a code, or whatever is added later. The account exists
    //       // by now, so a fault here is reported and does not fail the sign-up: an admin can give the role.
    //       after: (person) =>
    //         giveSignUpRoles(pool, person.id, roles).catch((error: unknown) =>
    //           reportError({ source: "process", sourceRef: "sign-up roles", error }),
    //         ),
    //     },
    //   },
    // },
    // defect:end single-tenant
    emailAndPassword: {
      enabled: true,
      // defect:feature email
      sendResetPassword: ({ user: person, token }) => emails.resetPassword(person, token),
      // Someone else may know the old password, and be signed in with it.
      revokeSessionsOnPasswordReset: true,
      // defect:end email
    },
    // defect:feature email
    // To refuse sign-in until the address is verified, add `requireEmailVerification: true` above.
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ user: person, url, token }) => emails.verifyAddress(person, url, token),
    },
    // Keeps only a hash of a reset link's token, so a copy of the database resets no password.
    verification: { storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed" } } },
    // defect:end email
    // Per address and route: 100 calls in 10 seconds, and 3 for signing in or up. Kept in the
    // database, so servers share it. `clientAddress` says which address a request is from.
    rateLimit: { enabled: true, storage: "database" },
    disabledPaths: [
      // defect:multi-tenant
      ...CLOSED_AUTH_PATHS,
      // defect:end multi-tenant
      // defect:feature email
      ...CLOSED_CODE_PATHS,
      // defect:end email
    ],
    plugins: [
      // Lets scripts send the session token as "Authorization: Bearer".
      bearer(),
      // defect:multi-tenant
      // Organisations, members, invitations and which organisation a session is in.
      organization({
        ...organisationOptions(pool, roles),
        // defect:feature email
        // The invitation's id is in the logs, so only the address it was sent to may say who can use it.
        requireEmailVerificationOnInvitation: true,
        // defect:end email
      }),
      // defect:end multi-tenant
      // defect:feature email
      // Signing in with a code sent to the address. A new address gets an account: to refuse those, add
      // `disableSignUp: true`.
      emailOTP({
        // Six digits could be found from a hash, so a copy of the database gets them encrypted.
        storeOTP: "encrypted",
        // From one network, for each route. Each code can be tried three times.
        rateLimit: { window: 60, max: 10 },
        sendVerificationOTP: async ({ email, otp, type }, call) => {
          if (type !== "sign-in" || (await emails.signInCode({ email }, otp))) return;
          // A code that was not sent must not work. Otherwise someone could ask for code after code, from
          // many places, and guess at each.
          await call?.context.internalAdapter.deleteVerificationByIdentifier(`sign-in-otp-${email.toLowerCase()}`);
        },
      }),
      // defect:end email
      // defect:feature mcp
      // MCP clients sign in with OAuth and call /mcp with an access token (surfaces/mcp-auth.ts).
      jwt(),
      oauthProvider(mcpOAuthOptions(baseURL)),
      // defect:end mcp
      // defect:feature passkeys
      // Passkeys for the site at baseURL. A web app on another origin is listed in PASSKEY_ORIGINS.
      passkey({
        rpName: APP_NAME,
        rpID: new URL(baseURL).hostname,
        origin: [baseURL, ...(process.env.PASSKEY_ORIGINS?.split(",").filter(Boolean) ?? [])],
      }),
      // defect:end passkeys
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
