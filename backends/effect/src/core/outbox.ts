import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Context, Layer, Schema } from "effect";

/** An email as it will be sent. */
export const Letter = Schema.Struct({
  to: Schema.String,
  subject: Schema.String,
  html: Schema.String,
  text: Schema.String,
});
export type Letter = typeof Letter.Type;

const readLetter = Schema.decodeUnknownSync(Schema.fromJsonString(Letter));

/**
 * Seals emails on their way to the workflow that sends them. A workflow's input is stored, and an email
 * can hold a link that lets someone in, so a copy of the database or its logs must not show it.
 */
export class Outbox extends Context.Service<
  Outbox,
  {
    /** Where people open the app, for links: BETTER_AUTH_URL. */
    readonly site: string;
    readonly seal: (id: string, letter: Letter) => string;
    /** Throws if it was sealed for another id, or with another BETTER_AUTH_SECRET. */
    readonly open: (id: string, sealed: string) => Letter;
  }
>()("dstack/Outbox") {
  static readonly layer = (authSecret: string, site: string): Layer.Layer<Outbox> => {
    const key = Buffer.from(hkdfSync("sha256", authSecret, "", "dstack outbox", 32));
    return Layer.succeed(Outbox, {
      site: site.replace(/\/$/, ""),
      seal: (id, letter) => {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(id));
        const sealed = Buffer.concat([cipher.update(JSON.stringify(letter), "utf8"), cipher.final()]);
        return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
      },
      open: (id, sealed) => {
        const bytes = Buffer.from(sealed, "base64url");
        const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 })
          .setAAD(Buffer.from(id))
          .setAuthTag(bytes.subarray(12, 28));
        return readLetter(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
      },
    });
  };
}
