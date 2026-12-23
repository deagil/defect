import { EventType, type StreamChunk } from "@tanstack/ai";
import { asc, eq, gt, sql } from "drizzle-orm";
import { Cause, Context, Deferred, Effect, Exit, Layer, Option, Stream } from "effect";
import { assistantLog, assistantRuns } from "../db/assistant-schema.js";
import { AppDb } from "../db/client.js";
import { chatChanged, chatStores, dropPending, isStale, mine, type Owner, STOPPED } from "./assistant-chats.js";
import { reportError } from "./errors.js";

/** A chunk, and its place in the log. A browser that lost the connection says the last one it has. */
export type Logged = { seq: number; chunk: StreamChunk };

/** Why a run ended before it was done. The browser gets it as the code of the `RUN_ERROR` that ends the log. */
const REASONS = {
  [STOPPED]: "Stopped.",
  cut_off: "The server restarted while the assistant was at work. Ask again to go on.",
  failed: "The assistant could not answer. Try again.",
};
type Reason = keyof typeof REASONS;

export const runError = (code: string, message: string): StreamChunk => ({
  type: EventType.RUN_ERROR,
  code,
  message,
  timestamp: Date.now(),
});

/** Past the end of any log: there is nothing left to read but that it is closed. */
const AFTER_ALL = 2 ** 31 - 1;

/** What this server knows of a run it is working on. */
type Local = { stop: Deferred.Deferred<void>; changed: Deferred.Deferred<void> };

const keyOf = (owner: Owner, runId: string) => [...Object.values(owner), runId].join("\n");

const make = Effect.gen(function* () {
  // Runs belong to the server, not to the request that started them, so they outlive the browser.
  const scope = yield* Effect.scope;
  const db = yield* AppDb;
  const atWork = new Map<string, Local>();

  /** Tells whoever follows the run on this server that there is more to read. */
  const wake = Effect.fnUntraced(function* (owner: Owner, runId: string) {
    const local = atWork.get(keyOf(owner, runId));
    if (!local) return;
    const { changed } = local;
    local.changed = Deferred.makeUnsafe();
    yield* Deferred.succeed(changed, undefined);
  });

  const append = Effect.fnUntraced(function* (owner: Owner, runId: string, from: number, chunks: StreamChunk[]) {
    if (chunks.length === 0) return;
    yield* db
      .insert(assistantLog)
      .values(chunks.map((chunk, index) => ({ ...owner, runId, seq: from + index, chunk })));
    yield* wake(owner, runId);
  });

  const nextSeq = Effect.fnUntraced(function* (owner: Owner, runId: string) {
    const [row] = yield* db
      .select({ next: sql<number>`coalesce(max(${assistantLog.seq}) + 1, 0)::int` })
      .from(assistantLog)
      .where(mine(assistantLog, owner, eq(assistantLog.runId, runId)));
    return row?.next ?? 0;
  });

  /** Ends a run that did not get to its own end. */
  const end = Effect.fnUntraced(function* (owner: Owner, runId: string, reason: Reason) {
    const { runs } = yield* chatStores(db, owner);
    const record = yield* Effect.promise(() => runs.get(runId));
    // Its conversation was deleted.
    if (!record) return;
    yield* append(owner, runId, yield* nextSeq(owner, runId), [runError(reason, REASONS[reason])]);
    yield* Effect.promise(() =>
      runs.update(runId, { status: reason === "stopped" ? "aborted" : "failed", finishedAt: Date.now() }),
    );
    yield* dropPending(db, owner, record.threadId);
  });

  const close = Effect.fnUntraced(function* (owner: Owner, runId: string) {
    yield* db
      .update(assistantRuns)
      .set({ closedAt: sql`now()` })
      .where(mine(assistantRuns, owner, eq(assistantRuns.id, runId)));
    yield* wake(owner, runId);
    yield* chatChanged(db, owner);
  });

  /** Says that this server is still at it. Returns once somebody wants it to stop. */
  const beat = Effect.fnUntraced(function* (owner: Owner, runId: string) {
    for (;;) {
      yield* Effect.sleep("2 seconds");
      const [row] = yield* db
        .update(assistantRuns)
        .set({ beatAt: sql`now()` })
        .where(mine(assistantRuns, owner, eq(assistantRuns.id, runId)))
        .returning({ record: assistantRuns.record });
      if (!row || row.record.cancelRequested) return;
    }
  });

  /** Starts a run that `startRun` has made. It goes on by itself, whoever is watching. */
  const start = Effect.fnUntraced(function* <E, R>(
    owner: Owner,
    runId: string,
    chunks: Stream.Stream<StreamChunk, E, R>,
  ) {
    const key = keyOf(owner, runId);
    const local: Local = { stop: Deferred.makeUnsafe(), changed: Deferred.makeUnsafe() };
    atWork.set(key, local);
    let seq = 0;
    const logged = chunks.pipe(
      Stream.groupedWithin(64, "50 millis"),
      Stream.runForEach((group) =>
        Effect.suspend(() => {
          const from = seq;
          seq += group.length;
          return append(owner, runId, from, [...group]);
        }),
      ),
      Effect.as("done" as const),
    );
    const stopped = Effect.raceFirst(Deferred.await(local.stop), beat(owner, runId)).pipe(
      Effect.as("stopped" as const),
    );
    yield* Effect.raceFirst(logged, stopped).pipe(
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          if (Exit.isSuccess(exit)) {
            if (exit.value === "stopped") yield* end(owner, runId, "stopped");
          } else if (Cause.hasInterruptsOnly(exit.cause)) {
            yield* end(owner, runId, "cut_off");
          } else {
            const error = Cause.squash(exit.cause);
            yield* Effect.promise(() => reportError({ source: "integration", sourceRef: "assistant", error }));
            yield* end(owner, runId, "failed");
          }
          yield* close(owner, runId);
        }).pipe(Effect.ensuring(Effect.sync(() => atWork.delete(key)))),
      ),
      Effect.ignoreCause,
      Effect.forkIn(scope),
    );
  });

  /** Ends a run whose server is gone, so that the person can go on. */
  const reap = Effect.fnUntraced(function* (owner: Owner) {
    const gone = yield* db
      .update(assistantRuns)
      .set({ beatAt: sql`now()` })
      .where(mine(assistantRuns, owner, isStale, sql`${assistantRuns.closedAt} is null`))
      .returning({ id: assistantRuns.id });
    for (const { id } of gone) {
      yield* end(owner, id, "cut_off");
      yield* close(owner, id);
    }
  });

  /** What a run says after `seq`, to its end, also if another server is at work on it. */
  const follow = (owner: Owner, runId: string, after: number): Stream.Stream<Logged> =>
    Stream.paginate(after, (seen: number) =>
      Effect.gen(function* () {
        for (;;) {
          const changed = atWork.get(keyOf(owner, runId))?.changed;
          const [run] = yield* db
            .select({ closedAt: assistantRuns.closedAt, isStale })
            .from(assistantRuns)
            .where(mine(assistantRuns, owner, eq(assistantRuns.id, runId)));
          const rows = yield* db
            .select({ seq: assistantLog.seq, chunk: assistantLog.chunk })
            .from(assistantLog)
            .where(mine(assistantLog, owner, eq(assistantLog.runId, runId), gt(assistantLog.seq, seen)))
            .orderBy(asc(assistantLog.seq))
            .limit(500);
          const last = rows.at(-1);
          if (last) return [rows, Option.some(last.seq)] as const;
          if (!run || run.closedAt) return [[], Option.none<number>()] as const;
          if (run.isStale) yield* reap(owner);
          // This server hears of a change at once. One made by another server is seen within a second.
          const heard = changed ? Deferred.await(changed) : Effect.never;
          yield* Effect.timeoutOption(heard, "1 second");
        }
      }).pipe(Effect.orDie),
    );

  /** Stops a run, on whichever server it is, and waits until it has. */
  const stop = Effect.fnUntraced(function* (owner: Owner, runId: string) {
    const { runs } = yield* chatStores(db, owner);
    yield* Effect.promise(() => runs.update(runId, { cancelRequested: true }));
    const local = atWork.get(keyOf(owner, runId));
    if (local) yield* Deferred.succeed(local.stop, undefined);
    yield* follow(owner, runId, AFTER_ALL).pipe(Stream.runDrain, Effect.timeoutOption("10 seconds"));
  });

  return { start, stop, reap, follow };
});

/** The assistant at work: runs that go on without a browser, and that any browser can follow. */
export class AssistantRuns extends Context.Service<AssistantRuns, Effect.Success<typeof make>>()(
  "defect/AssistantRuns",
) {
  static readonly layer = Layer.effect(AssistantRuns, make);
}
