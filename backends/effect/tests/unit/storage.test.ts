import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigProvider, Effect, Layer, Redacted } from "effect";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedLink, storageConfig, type StorageSettings } from "../../src/core/storage.js";
import { serveFolder } from "../../src/integrations/storage-folder.js";
import { Storage } from "../../src/integrations/storage.js";

const read = (env: Record<string, string>) => Effect.runPromise(storageConfig.parse(ConfigProvider.fromEnvRecord(env)));

const bucket = {
  STORAGE_URL: "https://files.example.com/bucket",
  STORAGE_REGION: "auto",
  STORAGE_ACCESS_KEY_ID: "id",
  STORAGE_SECRET_ACCESS_KEY: "secret",
};

describe("the settings for storage", () => {
  it("have a default in development", async () => {
    expect((await read({ DEFECT_ENV: "development" })).url.hostname).toBe("localhost");
  });

  it.each(Object.keys(bucket))("have none for %s anywhere else", async (name) => {
    expect((await read(bucket)).url.href).toBe(bucket.STORAGE_URL);
    const { [name]: _left, ...rest } = { ...bucket } as Record<string, string>;
    await expect(read(rest)).rejects.toThrow(name);
  });
});

describe("a signed link", () => {
  it("has the signature in AWS's own example", () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
    const link = signedLink(
      {
        method: "GET",
        url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
        at: new Date("2013-05-24T00:00:00Z"),
        seconds: 86_400,
      },
      {
        region: "us-east-1",
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
      },
    );
    expect(new URL(link).searchParams.get("X-Amz-Signature")).toBe(
      "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });
});

/** Deletes a file, with storage answering this. */
const removing = (status: number) => {
  const requests: HttpClientRequest.HttpClientRequest[] = [];
  const client = HttpClient.make((request) => {
    requests.push(request);
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status })));
  });
  const layer = Storage.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord(bucket))),
  );
  const removed = Effect.runPromise(Storage.remove({ key: "org/file" }).pipe(Effect.provide(layer)));
  return { requests, removed };
};

describe("deleting a file from storage", () => {
  it("asks for that object", async () => {
    const { requests, removed } = removing(204);
    await removed;
    expect(requests).toMatchObject([{ method: "DELETE" }]);
    expect(requests[0]?.url).toContain("https://files.example.com/bucket/org/file");
  });

  it("is done if it was already gone", async () => {
    await expect(removing(404).removed).resolves.toBeUndefined();
  });

  it("is a fault if storage says anything else", async () => {
    await expect(removing(503).removed).rejects.toThrow(/storage\.remove failed/);
  });
});

describe("the folder that stands in for a bucket in development", () => {
  const folder = mkdtempSync(join(tmpdir(), "defect-storage-"));
  let server: Server;
  let settings: StorageSettings;
  let file: URL;

  beforeAll(async () => {
    settings = await read(bucket);
    server = serveFolder(folder, settings).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    file = new URL(`http://127.0.0.1:${typeof address === "object" ? address?.port : ""}/files/org/one`);
  });
  afterAll(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const link = (method: "GET" | "PUT" | "DELETE", more: Partial<Parameters<typeof signedLink>[0]> = {}) =>
    signedLink({ method, url: file, at: new Date(), seconds: 60, ...more }, settings);
  const headers = { "content-type": "text/plain" };
  const upload = () => link("PUT", { headers: { ...headers, "content-length": "5" } });

  it("keeps a file, gives it back as the link says, and deletes it", async () => {
    expect((await fetch(link("GET"))).status).toBe(404);
    expect((await fetch(upload(), { method: "PUT", headers, body: "hello" })).status).toBe(200);
    const query = { "response-content-disposition": 'attachment; filename="a b.txt"' };
    const answer = await fetch(link("GET", { query }));
    expect(answer.headers.get("content-disposition")).toBe('attachment; filename="a b.txt"');
    expect(await answer.text()).toBe("hello");
    expect((await fetch(link("DELETE"), { method: "DELETE" })).status).toBe(204);
    expect((await fetch(link("GET"))).status).toBe(404);
  });

  it("lets a page on another address send files", async () => {
    const asked = await fetch(upload(), { method: "OPTIONS" });
    expect(asked.status).toBe(204);
    expect(asked.headers.get("access-control-allow-origin")).toBe("*");
  });

  it.each([
    ["is another size", () => fetch(upload(), { method: "PUT", headers, body: "hello!" })],
    [
      "is another type",
      () => fetch(upload(), { method: "PUT", headers: { "content-type": "text/html" }, body: "hello" }),
    ],
    ["goes to another place", () => fetch(upload().replace("/one", "/two"), { method: "PUT", headers, body: "hello" })],
    ["has a link for reading", () => fetch(link("GET"), { method: "PUT", headers, body: "hello" })],
    ["comes too late", () => fetch(link("GET", { at: new Date(Date.now() - 61_000) }))],
    ["has no link", () => fetch(file)],
  ])("refuses a request that %s", async (_why, send) => {
    expect((await send()).status).toBe(403);
  });
});
