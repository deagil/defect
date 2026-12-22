import { createHash, createHmac } from "node:crypto";
import { Config, Effect, Redacted, Schema } from "effect";

/** `dev` uses these, so that a new app can keep files before anyone has chosen where. */
const DEVELOPMENT = { url: "http://localhost:9100/files", region: "auto", keyId: "development", secret: "development" };

/** Has a default in development only. Elsewhere the server does not start without a value. */
const setting = <T>(config: Config.Config<T>, inDevelopment: T) =>
  Config.String("DSTACK_ENV").pipe(
    Config.withDefault(""),
    Config.flatMap((env) => (env === "development" ? config.pipe(Config.withDefault(inDevelopment)) : config)),
  );

/** Where files are kept: a bucket at S3, or at any other service with the same API. */
export const storageConfig = Config.all({
  /** The address of the bucket itself. An object's address is this, a slash and its key. */
  url: setting(Config.URL("STORAGE_URL"), new URL(DEVELOPMENT.url)),
  region: setting(Config.NonEmptyString("STORAGE_REGION"), DEVELOPMENT.region),
  accessKeyId: setting(Config.NonEmptyString("STORAGE_ACCESS_KEY_ID"), DEVELOPMENT.keyId),
  secretAccessKey: setting(Config.Redacted("STORAGE_SECRET_ACCESS_KEY"), Redacted.make(DEVELOPMENT.secret)),
  /** S3 takes at most 5 GB in one request. */
  maxFileMb: Config.schema(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 5000 })),
    "STORAGE_MAX_FILE_MB",
  ).pipe(Config.withDefault(100)),
});

export type StorageSettings = Config.Success<typeof storageConfig>;

/** The settings, for code inside an action. The server read them when it started, so they are right. */
export const storageSettings: Effect.Effect<StorageSettings> = Effect.orDie(storageConfig);

type Signing = Pick<StorageSettings, "region" | "accessKeyId" | "secretAccessKey">;

const SIGNATURE = "X-Amz-Signature";
const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest();
/** As S3 wants it: `encodeURIComponent` leaves five more characters alone than it should. */
const encode = (text: string) =>
  encodeURIComponent(text).replaceAll(/[!'()*]/g, (each) => `%${each.charCodeAt(0).toString(16).toUpperCase()}`);

/** The query, encoded and in the order that is signed. */
const canonicalQuery = (query: URLSearchParams) =>
  [...query]
    .filter(([name]) => name !== SIGNATURE)
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .toSorted()
    .join("&");

/** The signature that a link should have, by AWS Signature Version 4. `headers` have lower-case names. */
export function signatureOf(method: string, url: URL, headers: Record<string, string>, settings: Signing): string {
  const time = url.searchParams.get("X-Amz-Date") ?? "";
  const day = time.slice(0, 8);
  const names = (url.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
  const request = [
    method,
    url.pathname,
    canonicalQuery(url.searchParams),
    ...names.map((name) => `${name}:${headers[name]?.trim() ?? ""}`),
    "",
    names.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const scope = `${day}/${settings.region}/s3/aws4_request`;
  const text = ["AWS4-HMAC-SHA256", time, scope, createHash("sha256").update(request).digest("hex")].join("\n");
  const secret = `AWS4${Redacted.value(settings.secretAccessKey)}`;
  const key = [day, settings.region, "s3", "aws4_request"].reduce<string | Buffer>(hmac, secret);
  return hmac(key, text).toString("hex");
}

type Request = {
  method: "GET" | "PUT" | "DELETE";
  url: URL;
  at: Date;
  seconds: number;
  /** Headers the request must be sent with, exactly. Lower-case names. */
  headers?: Record<string, string>;
  query?: Record<string, string>;
};

/**
 * A link that lets whoever has it make this one request, until it expires. It is worked out here, with
 * no call to the storage service, so an action can make one.
 */
export function signedLink(request: Request, settings: Signing): string {
  const { method, at, seconds } = request;
  const url = new URL(request.url);
  const headers: Record<string, string> = { ...request.headers, host: url.host };
  const time = at.toISOString().replaceAll(/[-:]|\.\d+/g, "");
  const query = {
    ...request.query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${settings.accessKeyId}/${time.slice(0, 8)}/${settings.region}/s3/aws4_request`,
    "X-Amz-Date": time,
    "X-Amz-Expires": String(seconds),
    "X-Amz-SignedHeaders": Object.keys(headers).toSorted().join(";"),
  };
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const signature = signatureOf(method, url, headers, settings);
  url.search = `${canonicalQuery(url.searchParams)}&${SIGNATURE}=${signature}`;
  return url.href;
}

/** The address of an object in the bucket. */
export const objectUrl = (bucket: URL, key: string): URL => new URL(`${bucket.href.replace(/\/$/, "")}/${key}`);
