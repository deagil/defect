import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { account, session, user, verification } from "./db/platform-schema.js";

export function createAuth(pool: pg.Pool, secret: string, baseURL: string) {
  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle({ client: pool }), {
      provider: "pg",
      schema: { account, session, user, verification },
    }),
    emailAndPassword: { enabled: true },
    // Lets MCP clients and scripts send the session token as "Authorization: Bearer".
    plugins: [bearer()],
  });
}

export type Auth = ReturnType<typeof createAuth>;
