import { lt } from "drizzle-orm";
import { Clock, Effect } from "effect";
import { AppDb } from "../db/client.js";
import { idempotencyKeys } from "../db/platform-schema.js";

export const pruneIdempotencyKeys = Effect.fn("pruneIdempotencyKeys")(function* (olderThanDays: number) {
  const db = yield* AppDb;
  const now = yield* Clock.currentTimeMillis;
  const cutoff = new Date(now - olderThanDays * 86_400_000);
  const removed = yield* db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, cutoff)).returning();
  return removed.length;
});
