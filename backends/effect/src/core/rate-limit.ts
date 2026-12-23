import { sql } from "drizzle-orm";
import { Cause, Context, Effect, Result as Outcome } from "effect";
import { IpNetwork, NetAddress } from "effect/net";
import { AppDb } from "../db/client.js";
import { rateLimits, type Via } from "../db/platform-schema.js";
import { reportError } from "./errors.js";
import { type AppError, rateLimited } from "./result.js";

/** At most this many calls in this many seconds, for one person or, if nobody is signed in, one address. */
export type RateLimit = { calls: number; seconds: number };

/** What a limit needs to know of an action, and of a call (`ActionDef` and `RunRequest`). */
type Limited = { name: string; rateLimit: RateLimit | false | undefined };
type Caller = { actorId: string | null; ip?: string | null; requestId: string; via: Via };

/** Counters are deleted after a day (`core/logs.ts`), so no limit can cover more. */
const LONGEST = 86_400;

export function checkRateLimit(name: string, { calls, seconds }: RateLimit): void {
  const whole = Number.isInteger(calls) && Number.isInteger(seconds);
  if (!whole || calls < 1 || seconds < 1 || seconds > LONGEST) {
    throw new Error(`${name}: a rate limit is at least 1 call, in 1 to ${LONGEST} seconds, in whole numbers`);
  }
}

/** The limit shared by every action without one of its own. The server sets it from `src/rate-limit.ts`. */
export const DefaultRateLimit = Context.Reference<RateLimit>("defect/DefaultRateLimit", {
  defaultValue: () => ({ calls: 300, seconds: 60 }),
});

/** One caller's address. A home or an office gets a whole IPv6 /64, so its addresses count as one. */
function addressKey(ip: string | null | undefined): string {
  const parsed = NetAddress.ipFromString(ip ?? "");
  // Everyone whose address is unknown shares a limit, so hiding it gains nothing.
  if (Outcome.isFailure(parsed)) return "unknown";
  const address = NetAddress.toCanonical(parsed.success);
  if (NetAddress.isIpv4Address(address)) return NetAddress.formatIp(address);
  return IpNetwork.format(IpNetwork.fromAddressUnsafe(address, 64));
}

/**
 * Counts one use of `key`, and says so if it is one too many. The count is kept in Postgres with
 * Postgres's own clock, so every server shares it, and outside any transaction, so a rollback keeps it.
 * @public For limits on something other than an action's caller.
 */
export const countUse = Effect.fn("countUse")(function* (key: string, { calls, seconds }: RateLimit) {
  const db = yield* AppDb;
  const over = sql`${rateLimits.createdAt} <= now() - make_interval(secs => ${seconds})`;
  const [row] = yield* db
    .insert(rateLimits)
    .values({ key, calls: 1, createdAt: sql`now()` })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        calls: sql`CASE WHEN ${over} THEN 1 ELSE ${rateLimits.calls} + 1 END`,
        createdAt: sql`CASE WHEN ${over} THEN now() ELSE ${rateLimits.createdAt} END`,
      },
    })
    .returning({
      calls: rateLimits.calls,
      wait: sql<number>`ceil(extract(epoch FROM ${rateLimits.createdAt} - now()) + ${seconds})::int`,
    });
  if (!row || row.calls <= calls) return null;
  return rateLimited(Math.min(Math.max(row.wait, 1), seconds));
});

/** Only calls from outside count: webhooks are signed, and the server makes the others itself. */
const overLimit = Effect.fn("overLimit")(function* (action: Limited, request: Caller) {
  if (action.rateLimit === false || (request.via !== "http" && request.via !== "mcp")) return null;
  const limit = action.rateLimit ?? (yield* DefaultRateLimit);
  const who = request.actorId === null ? `address:${addressKey(request.ip)}` : `person:${request.actorId}`;
  return yield* countUse(`${action.rateLimit ? action.name : "*"} ${who}`, limit);
});

/** Counts a call, but lets it through if counting it fails. A broken counter must not stop the app. */
export const refuseOverLimit = (action: Limited, request: Caller): Effect.Effect<AppError | null, never, AppDb> =>
  overLimit(action, request).pipe(
    Effect.catchCause((cause) =>
      Effect.promise(() =>
        reportError({
          source: "action",
          sourceRef: action.name,
          requestId: request.requestId,
          error: Cause.squash(cause),
        }),
      ).pipe(Effect.as(null)),
    ),
  );
