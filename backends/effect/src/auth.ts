import { betterAuth } from "better-auth";
import pg from "pg";

export function createAuth(pool: pg.Pool, secret: string, baseURL: string) {
  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: pool,
    emailAndPassword: { enabled: true },
  });
}

export type Auth = ReturnType<typeof createAuth>;
