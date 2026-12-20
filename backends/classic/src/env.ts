export type RuntimeName = "bun" | "node";

export function readEnv(env: NodeJS.ProcessEnv = process.env) {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }
  return {
    databaseUrl,
    port: Number(env.PORT ?? "3000"),
    runtime: env.DSTACK_RUNTIME === "node" ? "node" : "bun",
    authSecret: env.BETTER_AUTH_SECRET ?? "dstack-dev-secret-change-me-32chars",
    authUrl: env.BETTER_AUTH_URL ?? "http://localhost:3000",
    testAuth: env.DSTACK_TEST_AUTH === "1",
    applicationVersion: env.DSTACK_APPLICATION_VERSION ?? "0.1.0",
  };
}
