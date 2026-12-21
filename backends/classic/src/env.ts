import { log } from "./core/log.js";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";

/** Loads `.env` from the package or the app root. Variables that are already set win. */
export function loadDotEnv(): void {
  for (const path of [join(process.cwd(), ".env"), join(process.cwd(), "../../.env")]) {
    if (existsSync(path)) loadEnvFile(path);
  }
}

function readAuthSecret(secret: string | undefined, development: boolean): string {
  if (secret) {
    if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be at least 32 characters");
    return secret;
  }
  if (!development) {
    throw new Error("BETTER_AUTH_SECRET is required. Set DSTACK_ENV=development to use a temporary one");
  }
  log("warn", "BETTER_AUTH_SECRET is not set. Using a temporary one, so sessions end when this process does");
  return randomBytes(32).toString("base64url");
}

export function readEnv(env: NodeJS.ProcessEnv = process.env) {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const development = env.DSTACK_ENV === "development";
  const testAuth = env.DSTACK_TEST_AUTH === "1";
  if (testAuth && !development) {
    throw new Error("DSTACK_TEST_AUTH lets a header choose the user, so it needs DSTACK_ENV=development");
  }
  const port = Number(env.PORT ?? "3000");
  return {
    databaseUrl: env.DATABASE_URL,
    // IPv4, because some container hosts have no IPv6. Set HOST to "::" for an IPv6-only network.
    host: env.HOST ?? "0.0.0.0",
    port,
    authSecret: readAuthSecret(env.BETTER_AUTH_SECRET, development),
    authUrl: env.BETTER_AUTH_URL ?? `http://localhost:${port}`,
    testAuth,
    // dstack:single-tenant
    // adminEmail: env.ADMIN_EMAIL || undefined,
    // dstack:end single-tenant
  };
}
