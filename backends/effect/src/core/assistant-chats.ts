import { EventType, type ModelMessage, modelMessagesToUIMessages } from "@tanstack/ai";
import type { AIPersistence, InterruptRecord, RunRecord } from "@tanstack/ai-persistence";
import { and, asc, desc, eq, type SQL, sql } from "drizzle-orm";
import { Effect } from "effect";
import { assistantChats, assistantInterrupts, assistantLog, assistantRuns } from "../db/assistant-schema.js";
import { AppDb } from "../db/client.js";

/** Whose chat it is. */
export type Owner = {
  // defect:multi-tenant
  orgId: string;
  // defect:end multi-tenant
  personId: string;
};

type OwnedTable = typeof assistantChats | typeof assistantRuns | typeof assistantInterrupts | typeof assistantLog;

/** Every query of the assistant's goes through this, so nobody reaches another's chat by guessing an id. */
export const mine = (table: OwnedTable, owner: Owner, ...more: SQL[]) => {
  const conditions = [eq(table.personId, owner.personId), ...more];
  // defect:multi-tenant
  conditions.push(eq(table.orgId, owner.orgId));
  // defect:end multi-tenant
  return and(...conditions);
};

/** The code of the `RUN_ERROR` that ends a run the person stopped. They know, so it is no problem. */
export const STOPPED = "stopped";

/** A server that has not said for this long that it is working on a run is gone. */
export const isStale = sql<boolean>`${assistantRuns.beatAt} < now() - interval '30 seconds'`;

type Stores = AIPersistence["stores"];
type ChatStores = Required<Pick<Stores, "messages" | "runs" | "interrupts">>;

/** The database, or a transaction in it. */
type Database = Pick<AppDb["Service"], "select" | "insert" | "update" | "delete" | "execute" | "transaction">;

const isPending = sql`${assistantInterrupts.record}->>'status' = 'pending'`;
const inChat = (chatId: string) => eq(assistantInterrupts.chatId, chatId);
const ofRun = (runId: string) => sql`${assistantInterrupts.record}->>'runId' = ${runId}`;

/** Where TanStack AI keeps one person's chat: the messages, the runs, and what they wait for. */
export const chatStores = Effect.fnUntraced(function* (db: Database, owner: Owner) {
  const run = Effect.runPromiseWith(yield* Effect.context());

  const runById = (id: string) => mine(assistantRuns, owner, eq(assistantRuns.id, id));
  const interruptById = (id: string) => mine(assistantInterrupts, owner, eq(assistantInterrupts.id, id));
  const interrupts = async (...where: SQL[]): Promise<InterruptRecord[]> => {
    const rows = await run(
      db
        .select({ record: assistantInterrupts.record })
        .from(assistantInterrupts)
        .where(mine(assistantInterrupts, owner, ...where))
        .orderBy(asc(sql`(${assistantInterrupts.record}->>'requestedAt')::numeric`), asc(assistantInterrupts.id)),
    );
    return rows.map((row) => row.record);
  };
  const answer = (id: string, patch: Partial<InterruptRecord>) =>
    run(
      db.transaction((tx) =>
        Effect.gen(function* () {
          const [row] = yield* tx.select().from(assistantInterrupts).where(interruptById(id)).for("update");
          if (row?.record.status !== "pending") return;
          const record = { ...row.record, ...patch, resolvedAt: Date.now() };
          yield* tx.update(assistantInterrupts).set({ record }).where(interruptById(id));
        }),
      ),
    );

  return {
    messages: {
      loadThread: async (chatId: string) => {
        const [chat] = await run(
          db
            .select({ messages: assistantChats.messages })
            .from(assistantChats)
            .where(mine(assistantChats, owner, eq(assistantChats.id, chatId))),
        );
        return chat?.messages ?? [];
      },
      saveThread: async (chatId, messages) => {
        await run(
          db
            .update(assistantChats)
            .set({ messages })
            .where(mine(assistantChats, owner, eq(assistantChats.id, chatId))),
        );
      },
    },
    runs: {
      createOrResume: async (input) => {
        const record: RunRecord = { ...input, status: input.status ?? "running" };
        const values = { ...owner, id: input.runId, chatId: input.threadId, record, startsAt: 0 };
        await run(db.insert(assistantRuns).values(values).onConflictDoNothing());
        const [row] = await run(db.select().from(assistantRuns).where(runById(input.runId)));
        return row?.record ?? record;
      },
      update: (runId, patch) =>
        run(
          db.transaction((tx) =>
            Effect.gen(function* () {
              const [row] = yield* tx.select().from(assistantRuns).where(runById(runId)).for("update");
              if (!row) return;
              yield* tx
                .update(assistantRuns)
                .set({ record: { ...row.record, ...patch } })
                .where(runById(runId));
            }),
          ),
        ),
      get: async (runId) => {
        const [row] = await run(db.select().from(assistantRuns).where(runById(runId)));
        return row?.record ?? null;
      },
      findActiveRun: async (chatId) => {
        const [row] = await run(
          db
            .select()
            .from(assistantRuns)
            .where(
              mine(
                assistantRuns,
                owner,
                eq(assistantRuns.chatId, chatId),
                sql`${assistantRuns.record}->>'status' = 'running'`,
              ),
            )
            .orderBy(sql`(${assistantRuns.record}->>'startedAt')::numeric desc`)
            .limit(1),
        );
        return row?.record ?? null;
      },
    },
    interrupts: {
      create: async (record) => {
        const values = { ...owner, id: record.interruptId, chatId: record.threadId };
        await run(
          db
            .insert(assistantInterrupts)
            .values({ ...values, record: { ...record, status: "pending" } })
            .onConflictDoNothing(),
        );
      },
      resolve: (id, response) => answer(id, { status: "resolved", response }),
      cancel: (id) => answer(id, { status: "cancelled" }),
      get: async (id) => {
        const [row] = await run(db.select().from(assistantInterrupts).where(interruptById(id)));
        return row?.record ?? null;
      },
      list: (chatId) => interrupts(inChat(chatId)),
      listPending: (chatId) => interrupts(inChat(chatId), isPending),
      listByRun: (runId) => interrupts(ofRun(runId)),
      listPendingByRun: (runId) => interrupts(ofRun(runId), isPending),
    },
  } satisfies ChatStores;
});

/** The person's chat, or undefined until they say something. */
const findChat = Effect.fnUntraced(function* (db: Database, owner: Owner) {
  const [chat] = yield* db.select().from(assistantChats).where(mine(assistantChats, owner)).limit(1);
  return chat;
});

const touch = { version: sql`${assistantChats.version} + 1` };

/** Tells the person's other devices to look again. */
export const chatChanged = Effect.fnUntraced(function* (db: Database, owner: Owner) {
  yield* db.update(assistantChats).set(touch).where(mine(assistantChats, owner));
});

/**
 * What was there before a run said anything. While it is at work its words are saved too, but a browser
 * hears those from the run itself, from the start, and would show them twice.
 */
function before(messages: ModelMessage[], startsAt: number): ModelMessage[] {
  const first = messages.findIndex((message, index) => index >= startsAt && message.role === "assistant");
  return first === -1 ? messages : messages.slice(0, first);
}

/** The chat as a browser draws it. */
export const readChat = Effect.fnUntraced(function* (owner: Owner) {
  const db = yield* AppDb;
  const chat = yield* findChat(db, owner);
  if (!chat) return null;
  const { runs, interrupts } = yield* chatStores(db, owner);
  const active = yield* Effect.promise(() => runs.findActiveRun(chat.id));
  const [run] = active
    ? yield* db
        .select({ startsAt: assistantRuns.startsAt })
        .from(assistantRuns)
        .where(mine(assistantRuns, owner, eq(assistantRuns.id, active.runId)))
    : [];
  const pending = yield* Effect.promise(() => interrupts.listPending(chat.id));
  const [first] = pending;
  // The log is of the last run alone, and ends with what went wrong with it.
  const [last] = yield* db
    .select({ chunk: assistantLog.chunk })
    .from(assistantLog)
    .where(mine(assistantLog, owner))
    .orderBy(desc(assistantLog.seq))
    .limit(1);
  const end = last?.chunk;
  const problem = end?.type === EventType.RUN_ERROR && end.code !== STOPPED ? end.message : null;
  return {
    id: chat.id,
    version: chat.version,
    tab: chat.tab,
    messages: modelMessagesToUIMessages(run ? before(chat.messages, run.startsAt) : chat.messages),
    problem,
    activeRun: active && { runId: active.runId },
    interrupts: first ? { runId: first.runId, pending: pending.map((each) => each.payload) } : null,
  };
});

export const chatVersion = Effect.fnUntraced(function* (owner: Owner) {
  const chat = yield* findChat(yield* AppDb, owner);
  return chat ? { id: chat.id, version: chat.version } : null;
});

/** Forgets the person's chat, so that the next message starts another. */
export const deleteChat = Effect.fnUntraced(function* (owner: Owner, chatId: string) {
  const db = yield* AppDb;
  yield* db.delete(assistantChats).where(mine(assistantChats, owner, eq(assistantChats.id, chatId)));
});

/** From now on, this tab does the steps on the page. */
export const moveChat = Effect.fnUntraced(function* (owner: Owner, chatId: string, tab: string) {
  const db = yield* AppDb;
  yield* db
    .update(assistantChats)
    .set({ ...touch, tab })
    .where(mine(assistantChats, owner, eq(assistantChats.id, chatId)));
});

/** Gives each step without a result one that says so, or the model would think it is still to come. */
export function closeSteps(messages: ModelMessage[], reason: string): ModelMessage[] {
  const answered = new Set(messages.flatMap((message) => (message.role === "tool" ? [message.toolCallId] : [])));
  return messages.flatMap((message) => [
    message,
    ...(message.toolCalls ?? [])
      .filter((call) => !answered.has(call.id))
      .map((call): ModelMessage => ({
        role: "tool",
        toolCallId: call.id,
        content: JSON.stringify({ error: reason }),
        error: reason,
      })),
  ]);
}

export const NOT_DONE = "This was not done: the person did not say yes or no, and went on with something else.";
export const CUT_OFF = "This was cut off. It may or may not have happened, so check before doing it again.";

/** What to do with what a run was waiting for, if it was not answered. */
export const dropPending = Effect.fnUntraced(function* (db: Database, owner: Owner, chatId: string) {
  const { messages, interrupts } = yield* chatStores(db, owner);
  yield* Effect.promise(async () => {
    const pending = await interrupts.listPending(chatId);
    for (const { interruptId } of pending) await interrupts.cancel(interruptId);
    const said = await messages.loadThread(chatId);
    const closed = closeSteps(said, pending.length > 0 ? NOT_DONE : CUT_OFF);
    if (closed.length > said.length) await messages.saveThread(chatId, closed);
  });
});

export type Start = {
  chatId: string;
  runId: string;
  tab: string;
  /** What the person said. Nothing if they answered. */
  messages: ModelMessage[];
  /** The ids of what the person answered, if this goes on with a run that had to ask. */
  answers: string[];
  /** Steps that only the tab working the page can have done. */
  isPageStep: (record: InterruptRecord) => boolean;
};

/**
 * Makes a run, if the chat is free. Two devices can ask at the same moment, so the check and the run are
 * under one lock. Says why not otherwise, which means that the browser is behind and should look again.
 */
export const startRun = Effect.fnUntraced(function* (owner: Owner, start: Start) {
  const db = yield* AppDb;
  return yield* db.transaction((tx) =>
    Effect.gen(function* () {
      yield* tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`defect_assistant ${Object.values(owner).join(" ")}`}, 0))`,
      );
      const { runs, interrupts } = yield* chatStores(tx, owner);
      const chat = yield* findChat(tx, owner);
      if (chat && chat.id !== start.chatId) return "Another device started a new conversation.";
      if (chat) {
        const active = yield* Effect.promise(() => runs.findActiveRun(chat.id));
        if (active) return "The assistant is already at work.";
        const pending = yield* Effect.promise(() => interrupts.listPending(chat.id));
        if (start.answers.length === 0) yield* dropPending(tx, owner, chat.id);
        else if (pending.length === 0 || pending.some((record) => !start.answers.includes(record.interruptId))) {
          return "That was already answered.";
        } else if (chat.tab !== start.tab && pending.some(start.isPageStep)) {
          return "Another tab is working the page.";
        }
        // What the runs before this one said is in the messages by now.
        yield* tx.delete(assistantLog).where(mine(assistantLog, owner));
        // A yes or no from another device leaves the page's steps with the tab that has the page.
        const tab = start.answers.length === 0 ? { tab: start.tab } : {};
        yield* tx
          .update(assistantChats)
          .set({ ...touch, ...tab })
          .where(mine(assistantChats, owner));
      } else {
        if (start.answers.length > 0) return "This conversation is over.";
        yield* tx.insert(assistantChats).values({ ...owner, id: start.chatId, tab: start.tab });
      }
      // Saved with the run, so that a device that looks now sees what the run is about.
      const { messages } = yield* chatStores(tx, owner);
      const said = [...(yield* Effect.promise(() => messages.loadThread(start.chatId))), ...start.messages];
      yield* Effect.promise(() => messages.saveThread(start.chatId, said));
      const record: RunRecord = {
        runId: start.runId,
        threadId: start.chatId,
        status: "running",
        startedAt: Date.now(),
      };
      const made = yield* tx
        .insert(assistantRuns)
        .values({ ...owner, id: start.runId, chatId: start.chatId, record, startsAt: said.length })
        .onConflictDoNothing()
        .returning({ id: assistantRuns.id });
      return made.length > 0 ? null : "That was already sent.";
    }),
  );
});
