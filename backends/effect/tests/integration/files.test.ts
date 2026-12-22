import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigProvider, Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { filesForget } from "../../src/actions/files.forget.js";
import { filesLeftovers } from "../../src/actions/files.leftovers.js";
import { actionRegistry } from "../../src/core/action.js";
import { storageConfig } from "../../src/core/storage.js";
import { appActions } from "../../src/core/workflow.js";
import { workflowEngineLayer } from "../../src/core/workflow-engine.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { serveFolder } from "../../src/integrations/storage-folder.js";
import { Storage } from "../../src/integrations/storage.js";
import { ServicesLive } from "../../src/services/index.js";
import { fileCleanup } from "../../src/workflows/files.workflow.js";
import { grantPermission } from "../support/access.js";
import { temporaryDatabase } from "../support/database.js";
import { bootServer, callAction, type RunningServer, signUp } from "../support/server.js";

const Created = z.object({ fileId: z.string() });
const UploadLink = z.object({ url: z.string(), headers: z.record(z.string(), z.string()) });
const DownloadLink = z.object({ url: z.string() });
const Listed = z.object({
  files: z.array(z.object({ fileId: z.string(), name: z.string(), sizeBytes: z.number() })),
  nextCursor: z.string().nullable(),
});

type Person = Awaited<ReturnType<typeof signUp>>;

describe("files", () => {
  const folder = mkdtempSync(join(tmpdir(), "dstack-files-"));
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let storage: Server;
  let server: RunningServer;
  let settings: Record<string, string>;
  let ada: Person;
  let bob: Person;

  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = createPool(database.url);
    const keys = { STORAGE_REGION: "auto", STORAGE_ACCESS_KEY_ID: "test", STORAGE_SECRET_ACCESS_KEY: "test" };
    const unused = ConfigProvider.fromEnvRecord({ ...keys, STORAGE_URL: "http://127.0.0.1" });
    storage = serveFolder(folder, await Effect.runPromise(storageConfig.parse(unused))).listen(0, "127.0.0.1");
    await once(storage, "listening");
    const address = storage.address();
    const port = typeof address === "object" ? address?.port : "";
    settings = { ...keys, STORAGE_URL: `http://127.0.0.1:${port}/files`, STORAGE_MAX_FILE_MB: "1" };
    server = await bootServer({ DATABASE_URL: database.url, ...settings });
    ada = await signUp(server.url);
    bob = await signUp(server.url);
    for (const permission of ["files.upload", "files.read", "files.delete", "files.clean-up"]) {
      await grantPermission(pool, ada.userId, permission);
    }
    await grantPermission(pool, bob.userId, "files.upload");
  }, 60_000);

  afterAll(async () => {
    server.signal("SIGTERM");
    await server.exited;
    storage.close();
    await pool.end();
    await database.drop();
    rmSync(folder, { recursive: true, force: true });
  });

  const call = (person: Person, name: string, input: object = {}) =>
    callAction(server.url, name, input, {
      authorization: person.authorization,
      "idempotency-key": crypto.randomUUID(),
    });
  const create = async (person: Person, name = "Résumé (1).txt") => {
    const answer = await call(person, "files.create", { name, contentType: "text/plain", sizeBytes: 5 });
    expect(answer.status).toBe(200);
    return Created.parse(answer.body).fileId;
  };
  const send = async (person: Person, fileId: string) => {
    const { url, headers } = UploadLink.parse((await call(person, "files.uploadLink", { fileId })).body);
    return fetch(url, { method: "PUT", headers, body: "hello" });
  };
  const listed = async () => Listed.parse((await call(ada, "files.list")).body).files.map((file) => file.fileId);
  const rowOf = async (fileId: string) =>
    (await pool.query("SELECT 1 FROM stored_files WHERE id = $1", [fileId])).rowCount;
  /** A file's name in the folder is the whole path of its link, and ends with its id. */
  const inStorage = (fileId: string) => readdirSync(folder).some((name) => name.endsWith(fileId));

  it("go to storage and back with links, and are gone from both places once deleted", async () => {
    const fileId = await create(ada);
    expect((await send(ada, fileId)).status).toBe(200);
    // Nobody can see it until it is finished.
    expect(await listed()).not.toContain(fileId);
    expect((await call(ada, "files.downloadLink", { fileId })).status).toBe(404);
    expect((await call(ada, "files.finish", { fileId })).status).toBe(200);
    expect(await listed()).toContain(fileId);

    const { url } = DownloadLink.parse((await call(ada, "files.downloadLink", { fileId })).body);
    const answer = await fetch(url);
    expect(await answer.text()).toBe("hello");
    expect(answer.headers.get("content-type")).toBe("text/plain");
    expect(answer.headers.get("content-disposition")).toBe(
      "attachment; filename=\"R_sum_ _1_.txt\"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%281%29.txt",
    );

    expect(inStorage(fileId)).toBe(true);
    expect((await call(ada, "files.delete", { fileId })).status).toBe(200);
    expect(await listed()).not.toContain(fileId);
    expect((await call(ada, "files.downloadLink", { fileId })).status).toBe(404);
    while (await rowOf(fileId)) await new Promise((resolve) => void setTimeout(resolve, 50));
    expect(inStorage(fileId)).toBe(false);
  });

  it("can only be uploaded by whoever started, and only until they finish", async () => {
    const fileId = await create(ada);
    for (const name of ["files.uploadLink", "files.finish"]) {
      expect((await call(bob, name, { fileId })).status).toBe(404);
    }
    expect((await call(ada, "files.finish", { fileId })).status).toBe(200);
    expect((await call(ada, "files.uploadLink", { fileId })).status).toBe(404);
  });

  it("are listed in pages, newest first", async () => {
    const made = [await create(ada), await create(ada)];
    for (const fileId of made) await call(ada, "files.finish", { fileId });
    const first = Listed.parse((await call(ada, "files.list", { limit: 1 })).body);
    const second = Listed.parse((await call(ada, "files.list", { limit: 1, cursor: first.nextCursor })).body);
    expect([...first.files, ...second.files].map((file) => file.fileId)).toEqual(made.toReversed());
  });

  it("need a permission for each thing done with them", async () => {
    const fileId = await create(bob);
    for (const name of ["files.list", "files.downloadLink", "files.delete", "files.leftovers", "files.forget"]) {
      expect((await call(bob, name, /list|leftovers/.test(name) ? {} : { fileId })).status).toBe(403);
    }
  });

  it("are refused when they are too large or have no proper name", async () => {
    const file = { name: "a.txt", contentType: "text/plain", sizeBytes: 5 };
    for (const wrong of [{ sizeBytes: 1_000_001 }, { name: "a\nb" }, { name: "" }, { contentType: "text" }]) {
      expect((await call(ada, "files.create", { ...file, ...wrong })).status).toBe(400);
    }
  });

  it("leave no link in the logs", async () => {
    const fileId = await create(ada);
    await send(ada, fileId);
    const { rows } = await pool.query<{ log: string }>(
      "SELECT string_agg(a::text, '') AS log FROM dstack.action_log a",
    );
    expect(rows[0]?.log).toContain(fileId);
    expect(rows[0]?.log).not.toContain("X-Amz");
    expect(server.output()).not.toContain("X-Amz");
  });
  // dstack:multi-tenant

  it("belong to one organisation, and no other can reach them", async () => {
    const fileId = await create(ada);
    await call(ada, "files.finish", { fileId });
    const eve = await signUp(server.url);
    for (const permission of ["files.read", "files.delete"]) await grantPermission(pool, eve.userId, permission);
    expect(Listed.parse((await call(eve, "files.list")).body).files).toEqual([]);
    for (const name of ["files.downloadLink", "files.delete"]) {
      expect((await call(eve, name, { fileId })).status).toBe(404);
    }
  });
  // dstack:end multi-tenant

  it("are cleaned up at night if nobody finished them, or if storage was down when they were deleted", async () => {
    const [kept, recent, abandoned, deleted] = [
      await create(ada),
      await create(ada),
      await create(ada),
      await create(ada),
    ];
    for (const fileId of [kept, abandoned, deleted]) await send(ada, fileId);
    for (const fileId of [kept, deleted]) await call(ada, "files.finish", { fileId });
    await pool.query("UPDATE stored_files SET created_at = now() - interval '26 hours' WHERE id = ANY($1)", [
      [kept, abandoned],
    ]);
    await pool.query("UPDATE stored_files SET deleted_at = now() WHERE id = $1", [deleted]);
    // Too late to go on with it.
    expect((await call(ada, "files.uploadLink", { fileId: abandoned })).status).toBe(404);
    // The cleanup goes by the record, so this must not drop one that is in use.
    expect((await call(ada, "files.forget", { fileId: kept })).status).toBe(200);

    for (const fileId of [kept, abandoned, deleted]) expect(inStorage(fileId)).toBe(true);
    // The server above shares this database, so either of the two may run it.
    const runtime = ManagedRuntime.make(
      fileCleanup.layer.pipe(
        Layer.provide(appActions(actionRegistry([filesForget, filesLeftovers]))),
        Layer.provideMerge(workflowEngineLayer({ secret: "files-test-secret-that-is-long-enough" })),
        Layer.provide(Storage.layer),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord(settings))),
        Layer.provide(ServicesLive),
        Layer.provideMerge(databaseLayer(database.url)),
      ),
    );
    await runtime.runPromise(fileCleanup.workflow.execute({ due: "tonight" }));
    await runtime.dispose();

    expect([kept, abandoned, deleted].map(inStorage)).toEqual([true, false, false]);
    expect(await Promise.all([kept, recent, abandoned, deleted].map(rowOf))).toEqual([1, 1, 0, 0]);
  });
});
