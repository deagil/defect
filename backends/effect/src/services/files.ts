import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { Context, DateTime, Effect, Layer } from "effect";
import { CurrentActor, Db, ReadDb } from "../core/context.js";
import { type Forbidden, InvalidInput, type NotFound, notFound } from "../core/failures.js";
import { objectUrl, signedLink, storageSettings } from "../core/storage.js";
import { storedFiles } from "../db/storage-schema.js";

type StoredFile = typeof storedFiles.$inferSelect;
type NewFile = Pick<StoredFile, "name" | "contentType" | "sizeBytes">;
/** A link, and when it stops working. Anyone who has it can use it until then. */
type Link = { url: string; expiresAt: string };

const LINK_MINUTES = 15;
/** How long someone has to finish an upload. The cleanup leaves files alone for an hour more. */
const UPLOAD_HOURS = 24;
export const ABANDONED_HOURS = UPLOAD_HOURS + 1;

/** Where a file is in the bucket. */
// defect:multi-tenant
export const objectKey = ({ orgId, id }: Pick<StoredFile, "id" | "orgId">): string => `${orgId}/${id}`;
// defect:end multi-tenant
// defect:single-tenant
// export const objectKey = ({ id }: Pick<StoredFile, "id">): string => id;
// defect:end single-tenant

/** Saved under the file's own name, and never opened as a page. */
const attachment = (name: string) =>
  `attachment; filename="${name.replaceAll(/[^\w .-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replaceAll(/['()*]/g, (each) => `%${each.charCodeAt(0).toString(16)}`)}`;

const link = Effect.fnUntraced(function* (request: {
  method: "GET" | "PUT";
  file: StoredFile;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}) {
  const settings = yield* storageSettings;
  const now = yield* DateTime.now;
  const { file, ...rest } = request;
  const url = objectUrl(settings.url, objectKey(file));
  return {
    url: signedLink({ ...rest, url, at: DateTime.toDateUtc(now), seconds: LINK_MINUTES * 60 }, settings),
    expiresAt: DateTime.formatIso(DateTime.add(now, { minutes: LINK_MINUTES })),
  };
});

/**
 * Files, for actions. The actions in `actions/files.*.ts` let someone with a permission reach every file.
 * To let people reach only some, such as the receipts of their own invoices, call this from an action of
 * your own that has the right `access`. It checks no permission itself.
 */
export class Files extends Context.Service<
  Files,
  {
    /** Makes a place for a file that the caller is about to upload. */
    readonly create: (
      file: NewFile,
    ) => Effect.Effect<string, InvalidInput | EffectDrizzleQueryError, Db | CurrentActor>;
    /** Where the caller sends the file they made a place for, with PUT and exactly these headers. */
    readonly uploadLink: (
      id: string,
    ) => Effect.Effect<
      Link & { headers: Record<string, string> },
      NotFound | EffectDrizzleQueryError,
      ReadDb | CurrentActor
    >;
    /** Makes the caller's file visible, once they have sent it. */
    readonly finish: (
      id: string,
    ) => Effect.Effect<void, NotFound | Forbidden | EffectDrizzleQueryError, Db | ReadDb | CurrentActor>;
    /** Where a finished file can be fetched, with GET. */
    readonly downloadLink: (id: string) => Effect.Effect<Link, NotFound | EffectDrizzleQueryError, ReadDb>;
    /** Hides a finished file. Start the `fileRemoval` workflow with the result, to delete it from storage. */
    readonly remove: (
      id: string,
    ) => Effect.Effect<{ fileId: string; key: string }, NotFound | Forbidden | EffectDrizzleQueryError, Db>;
  }
>()("defect/Files") {
  static readonly layer = Layer.sync(Files, () => {
    const create = Effect.fn("Files.create")(function* (file: NewFile) {
      const { maxFileMb } = yield* storageSettings;
      if (file.sizeBytes > maxFileMb * 1_000_000) {
        return yield* new InvalidInput({ message: `A file can be at most ${maxFileMb} MB` });
      }
      const db = yield* Db;
      const actor = yield* CurrentActor;
      const [created] = yield* db.insert(storedFiles).values({ ...file, uploadedBy: actor.id });
      return created?.id ?? "";
    });

    /** The caller's own file, while they can still upload it. */
    const uploading = Effect.fnUntraced(function* (id: string) {
      const db = yield* ReadDb;
      const actor = yield* CurrentActor;
      const since = DateTime.toDateUtc(DateTime.subtract(yield* DateTime.now, { hours: UPLOAD_HOURS }));
      const mine = and(eq(storedFiles.id, id), eq(storedFiles.uploadedBy, actor.id));
      const [file] = yield* db
        .select()
        .from(storedFiles)
        .where(and(mine, isNull(storedFiles.uploadedAt), gt(storedFiles.createdAt, since)));
      return file ?? (yield* notFound("Unfinished upload", id));
    });
    const uploadLink = Effect.fn("Files.uploadLink")(function* (id: string) {
      const file = yield* uploading(id);
      const headers = { "content-type": file.contentType };
      // The size is part of the signature, so storage refuses a file of any other. Browsers set it themselves.
      const signed = { ...headers, "content-length": String(file.sizeBytes) };
      return { ...(yield* link({ method: "PUT", file, headers: signed })), headers };
    });
    const finish = Effect.fn("Files.finish")(function* (id: string) {
      yield* uploading(id);
      const db = yield* Db;
      const uploadedAt = DateTime.toDateUtc(yield* DateTime.now);
      yield* db.update(storedFiles).set({ uploadedAt }).where(eq(storedFiles.id, id));
    });

    const downloadLink = Effect.fn("Files.downloadLink")(function* (id: string) {
      const db = yield* ReadDb;
      const [file] = yield* db
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.id, id), isNotNull(storedFiles.uploadedAt), isNull(storedFiles.deletedAt)));
      if (!file) return yield* notFound("File", id);
      const query = {
        "response-content-type": file.contentType,
        "response-content-disposition": attachment(file.name),
      };
      return yield* link({ method: "GET", file, query });
    });
    const remove = Effect.fn("Files.remove")(function* (id: string) {
      const db = yield* Db;
      const deletedAt = DateTime.toDateUtc(yield* DateTime.now);
      const [file] = yield* db
        .update(storedFiles)
        .set({ deletedAt })
        .where(and(eq(storedFiles.id, id), isNotNull(storedFiles.uploadedAt), isNull(storedFiles.deletedAt)));
      if (!file) return yield* notFound("File", id);
      return { fileId: id, key: objectKey(file) };
    });
    return { create, uploadLink, finish, downloadLink, remove };
  });
}
