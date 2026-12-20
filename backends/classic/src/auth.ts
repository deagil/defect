import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
import type { Database } from "./db/client.js";
import { account, session, user, verification } from "./db/platform-schema.js";

export function createAuth(db: Database, secret: string, baseURL: string) {
  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: drizzleAdapter(db, { provider: "pg", schema: { account, session, user, verification } }),
    emailAndPassword: { enabled: true },
    // Lets MCP clients and scripts send the session token as "Authorization: Bearer".
    plugins: [bearer()],
  });
}

export type Auth = ReturnType<typeof createAuth>;
