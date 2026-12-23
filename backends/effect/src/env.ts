import { log } from "./core/log.js";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { Config, ConfigProvider, Effect, Option, Result, Schema } from "effect";
import { IpNetwork, NetAddress } from "effect/net";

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
    throw new Error("BETTER_AUTH_SECRET is required. Set DEFECT_ENV=development to use a temporary one");
  }
  log("warn", "BETTER_AUTH_SECRET is not set. Using a temporary one, so sessions end when this process does");
  return randomBytes(32).toString("base64url");
}

/** Reads "10.0.0.0/8, 192.0.2.7": networks, or single addresses. */
function readProxies(list: string): IpNetwork.IpNetwork[] {
  return list.split(",").flatMap((entry) => {
    const name = entry.trim();
    if (name === "") return [];
    const address = Result.map(NetAddress.ipFromString(name), (ip) =>
      IpNetwork.fromAddressUnsafe(ip, NetAddress.isIpv4Address(ip) ? 32 : 128),
    );
    const network = Result.isSuccess(address) ? address : IpNetwork.fromString(name);
    if (Result.isSuccess(network)) return [network.success];
    throw new Error(`TRUSTED_PROXIES: "${name}" is not an address or a network such as 10.0.0.0/8`);
  });
}

const text = (name: string) => Config.schema(Schema.NonEmptyString, name);
const Port = Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 65_535 }));

const settings = Config.all({
  DATABASE_URL: text("DATABASE_URL"),
  DEFECT_ENV: Config.option(text("DEFECT_ENV")),
  DEFECT_TEST_AUTH: Config.option(text("DEFECT_TEST_AUTH")),
  // IPv4, because some container hosts have no IPv6. Set HOST to "::" for an IPv6-only network.
  HOST: Config.withDefault(text("HOST"), "0.0.0.0"),
  PORT: Config.withDefault(Config.schema(Port, "PORT"), 3000),
  // Proxies in front of the server, whose x-forwarded-for says who is calling. Empty for none.
  TRUSTED_PROXIES: Config.option(text("TRUSTED_PROXIES")),
  BETTER_AUTH_SECRET: Config.option(text("BETTER_AUTH_SECRET")),
  BETTER_AUTH_URL: Config.option(text("BETTER_AUTH_URL")),
  // defect:single-tenant
  // ADMIN_EMAIL: Config.option(text("ADMIN_EMAIL")),
  // defect:end single-tenant
});

/** The server's settings. A missing or wrong one throws an error that names it, so the server does not start. */
export function readEnv(env: NodeJS.ProcessEnv = process.env) {
  // An empty value counts as not set, as in a `.env` file with the line left blank.
  const found = Effect.runSync(
    settings
      .parse(ConfigProvider.fromEnvRecord(env))
      .pipe(Effect.catch((error) => Effect.die(new Error(`Wrong settings: ${error.cause.message}`)))),
  );
  const development = Option.contains(found.DEFECT_ENV, "development");
  const testAuth = Option.contains(found.DEFECT_TEST_AUTH, "1");
  if (testAuth && !development) {
    throw new Error("DEFECT_TEST_AUTH lets a header choose the user, so it needs DEFECT_ENV=development");
  }
  return {
    databaseUrl: found.DATABASE_URL,
    host: found.HOST,
    port: found.PORT,
    trustedProxies: readProxies(Option.getOrElse(found.TRUSTED_PROXIES, () => "")),
    authSecret: readAuthSecret(Option.getOrUndefined(found.BETTER_AUTH_SECRET), development),
    authUrl: Option.getOrElse(found.BETTER_AUTH_URL, () => `http://localhost:${found.PORT}`),
    testAuth,
    // defect:single-tenant
    // adminEmail: Option.getOrUndefined(found.ADMIN_EMAIL),
    // defect:end single-tenant
  };
}
