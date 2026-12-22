import { createHash, randomBytes } from "node:crypto";

// Links that let someone in without signing in, such as "reply to this invitation" in an email. The
// record holds only a hash, so a copy of the database opens nothing.

export const hashSecret = (secret: string): string => createHash("sha256").update(secret).digest("hex");

/**
 * A new link for one record. Save `hash` in the record's column, and put `secret` in the link. Saving
 * another hash, or none, stops the old link working.
 * @public Apps call this from their actions.
 */
export function newLink(): { secret: string; hash: string } {
  const secret = randomBytes(32).toString("base64url");
  return { secret, hash: hashSecret(secret) };
}
