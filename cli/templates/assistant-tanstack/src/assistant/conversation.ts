import { ChatClient, type ChatClientSnapshot, type ServerToolApprovalInterrupt } from "@tanstack/ai-client";
import { elementOf } from "@ui-sdk/react/observe";
import { useSyncExternalStore } from "react";
import { type Action, type Call, type Chat, connection, readLatest, refusal, tell } from "./protocol";
import type { Question } from "./question";
import { thisTab } from "./tab";
import { history, type Outcome, pageTools, runCall, titleOf, worksPage } from "./tools";

/**
 * The conversation, as this tab sees it. The server holds it and does the work, so it goes on when the
 * tab is closed, and is the same on every device. Two things need a browser: a yes or no from the
 * person, which any device can give, and steps on the page, which only one tab does.
 */

export type Entry =
  | { id: string; type: "person" | "assistant" | "problem"; text: string }
  | { id: string; type: "step"; title: string; state: "running" | "done" | "failed" };

type State = {
  /** Whose conversation it is. */
  person: string | undefined;
  entries: Entry[];
  busy: boolean;
  /** It has started to work the page, and is not finished. The person should be able to see that. */
  onPage: boolean;
  /** It waits for a step on the page, and the tab that has the page is not doing it. */
  elsewhere: boolean;
  /** A change that waits for a yes. */
  approval: Question | undefined;
  /** Values the assistant changed since the last question, and that can be put back. */
  changes: number;
};

const nobody: State = {
  person: undefined,
  entries: [],
  busy: false,
  onPage: false,
  elsewhere: false,
  approval: undefined,
  changes: 0,
};
let state = nobody;
const listeners = new Set<() => void>();

function set(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useConversation = (): State =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => nobody,
  );

/** How often to ask whether another device changed something. */
const LOOK_AGAIN = 3_000;
/** How long the tab that has the page may take over a step before another offers to do it. */
const PATIENCE = 6_000;

let tab = "";
let client: ChatClient | undefined;
let unfollow: (() => void) | undefined;
let actions: Record<string, Action> = {};
/** What the server said when this tab last looked. Undefined means that it has to look again. */
let since: string | undefined;
let mayWorkPage = false;
/** Aborted when the person stops the assistant, which also ends a step on the page. */
let turn = new AbortController();
/** Steps on the page that this tab has begun, so that none is done twice. */
let begun = new Set<string>();
let working = false;
let chatId = "";
/** What comes after the conversation, and only this tab knows. */
let problem: string | undefined;
let undone = false;
/** Why the server did not take a message or an answer, while this tab finds out how things are. */
let conflict: string | undefined;
let note: string | undefined;
let waitingSince: number | undefined;
/** Titles of steps as they were when they ran. A button may be gone from the page afterwards. */
const titles = new Map<string, string>();

function title(call: Call): string {
  const known = titles.get(call.id);
  if (known !== undefined) return known;
  const made = titleOf(call);
  if (call.input !== undefined) titles.set(call.id, made);
  return made;
}

function callOf(part: { id: string; name: string; input?: unknown }): Call {
  const action = actions[part.name];
  return { id: part.id, name: part.name, input: part.input, ...(action ? { action } : {}) };
}

/** What the server adds to a question for the model alone. */
const isNote = (id: string): boolean => id.startsWith("note-");

function entriesOf({ messages }: ChatClientSnapshot, busy: boolean): Entry[] {
  const entries = messages.flatMap((message): Entry[] => {
    if (isNote(message.id) || (message.role !== "user" && message.role !== "assistant")) return [];
    const wentWrong = new Set(
      message.parts.flatMap((part) => (part.type === "tool-result" && part.state === "error" ? [part.toolCallId] : [])),
    );
    const finished = new Set(message.parts.flatMap((part) => (part.type === "tool-result" ? [part.toolCallId] : [])));
    return message.parts.flatMap((part, index): Entry[] => {
      if (part.type === "text" && part.content.trim() !== "") {
        const type = message.role === "user" ? "person" : "assistant";
        return [{ id: `${message.id}-${index}`, type, text: part.content }];
      }
      if (part.type !== "tool-call") return [];
      const done = finished.has(part.id) || part.state === "complete";
      const unfinished = busy ? "running" : "failed";
      const how = wentWrong.has(part.id) || part.state === "error" ? "failed" : done ? "done" : unfinished;
      return [{ id: part.id, type: "step", title: title(callOf(part)), state: how }];
    });
  });
  if (undone) entries.push({ id: "undone", type: "step", title: "Undone", state: "done" });
  if (problem !== undefined) entries.push({ id: "problem", type: "problem", text: problem });
  return entries;
}

/** The steps on the page that the assistant waits for, in the order it asked for them. */
function pageSteps(): Call[] {
  return (client?.getInterruptDescriptors() ?? []).flatMap((descriptor) => {
    const { kind, toolName, input } = descriptor.metadata ?? {};
    if (kind !== "client_tool" || typeof toolName !== "string" || !descriptor.toolCallId) return [];
    return [{ id: descriptor.toolCallId, name: toolName, input }];
  });
}

const isApproval = (each: { kind: string }): each is ServerToolApprovalInterrupt =>
  each.kind === "server-tool-approval";

function approval(snapshot: ChatClientSnapshot): Question | undefined {
  const next = snapshot.interruptState.interrupts.find((each) => each.status === "pending" && isApproval(each));
  if (!next || !isApproval(next)) return undefined;
  return {
    id: next.id,
    text: actions[next.toolName]?.description ?? next.toolName,
    detail: JSON.stringify(next.originalArgs, null, 2),
    answer: (yes) => next.resolveInterrupt(yes),
  };
}

/** Takes over what TanStack AI's client knows. Runs on every change of it. */
function draw(): void {
  if (!client) return;
  const snapshot = client.getSnapshot();
  const steps = pageSteps();
  const busy = snapshot.isLoading || steps.length > 0 || snapshot.interruptState.hasPendingInterrupts;
  const left = steps.filter((step) => !begun.has(step.id));
  const waits = left.length > 0 && !mayWorkPage;
  if (!waits) waitingSince = undefined;
  else if (waitingSince === undefined) {
    waitingSince = Date.now();
    setTimeout(draw, PATIENCE);
  }
  set({
    entries: entriesOf(snapshot, busy),
    busy,
    approval: approval(snapshot),
    elsewhere: waitingSince !== undefined && Date.now() - waitingSince >= PATIENCE,
    ...(busy ? {} : { onPage: false, changes: countChanges() }),
  });
  if (left.length > 0 && mayWorkPage) void workPage();
}

/** What can still be put back. A form that was sent and closed cannot. */
const countChanges = (): number =>
  history.entries().filter((entry) => entry.source === "agent" && !entry.reverted && elementOf(entry.ref)?.isConnected)
    .length;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Does the steps on the page, one at a time, because one may move to the page that the next one works. */
async function workPage(): Promise<void> {
  if (working) return;
  working = true;
  try {
    for (;;) {
      const { signal } = turn;
      const call = pageSteps().find((step) => !begun.has(step.id));
      if (!call || !mayWorkPage || signal.aborted) return;
      begun.add(call.id);
      if (worksPage(call)) set({ onPage: true });
      const outcome = await runCall(call, signal).catch((error: unknown): Outcome => ({
        ok: false,
        value: messageOf(error),
      }));
      if (signal.aborted) return;
      set({ changes: countChanges() });
      // The answer goes to the server by itself once every step that it waits for has one.
      // Not awaited, because that would take until the assistant is done with all of it.
      void client?.addToolResult({
        tool: call.name,
        toolCallId: call.id,
        ...(outcome.ok
          ? { output: JSON.parse(JSON.stringify(outcome.value ?? null)) }
          : { output: null, state: "output-error", errorText: JSON.stringify(outcome.value) }),
      });
    }
  } finally {
    working = false;
  }
}

/** Shows this conversation from now on, and follows the answer that is being written in it, if any. */
function show(chat: Chat | null): void {
  unfollow?.();
  client?.dispose();
  turn.abort();
  turn = new AbortController();
  begun = new Set();
  mayWorkPage = chat?.tab === tab;
  chatId = chat?.id ?? crypto.randomUUID();
  const runId = chat?.activeRun?.runId ?? chat?.interrupts?.runId;
  const made = new ChatClient({
    threadId: chatId,
    connection,
    tools: pageTools,
    forwardedProps: { tab },
    initialMessages: chat?.messages ?? [],
    ...(runId === undefined
      ? {}
      : {
          initialResumeSnapshot: {
            resumeState: { threadId: chatId, runId },
            ...(chat?.activeRun ? {} : { pendingInterrupts: chat?.interrupts?.pending ?? [] }),
          },
        }),
    onError: (error) => void failed(error, made),
    onChunk: (chunk) => {
      stopped = "code" in chunk && chunk.code === "stopped";
    },
  });
  client = made;
  unfollow = made.subscribeSnapshot(draw);
  made.attach();
  draw();
}

/** Whether the answer ended because the person stopped it, here or on another device. */
let stopped = false;

async function failed(error: Error, from: ChatClient): Promise<void> {
  if (from !== client || stopped) return;
  // An error in the answer itself has the server's words. One of the connection is wrapped.
  if (error.name === "Error") problem = error.message;
  else {
    const { status, message } = refusal(error);
    problem = message;
    // Another device was first, or nobody knows how far it got. The server does.
    if (status === 409) conflict = message;
    if (status === 409 || status === 0) since = undefined;
  }
  draw();
}

/** Whether this tab shows the conversation as the server has it. Taking it over again would lose a step's result. */
function isShown(chat: Chat | null): boolean {
  if (!client || chat?.id !== chatId || chat.activeRun || (chat.tab === tab) !== mayWorkPage) return false;
  const waits = client.getInterruptDescriptors().map((each) => each.id);
  const pending = chat.interrupts?.pending.map((each) => each.id) ?? [];
  const last = client.getSnapshot().messages.at(-1)?.id;
  return last === chat.messages.at(-1)?.id && waits.toSorted().join() === pending.toSorted().join();
}

let looking = false;
const isAtWork = (): boolean => client?.getIsLoading() === true || working;

/** Sees whether another device changed something, and shows that. */
async function look(): Promise<void> {
  const { person } = state;
  // What this tab is doing itself, it hears of anyway.
  if (looking || person === undefined || isAtWork()) return;
  looking = true;
  try {
    const latest = await readLatest(since);
    if (!latest || state.person !== person || isAtWork()) return;
    ({ since, actions } = latest);
    problem = latest.chat?.problem ?? conflict;
    conflict = undefined;
    if (isShown(latest.chat)) draw();
    else show(latest.chat);
  } catch {
    // Not reachable just now. The next look may be.
  } finally {
    looking = false;
  }
}

/** Takes up this person's conversation. Someone else's, from before they signed in here, is dropped. */
export async function continueAs(person: string): Promise<void> {
  if (state.person === person) return;
  since = undefined;
  problem = undefined;
  undone = false;
  set({ ...nobody, person });
  tab = await thisTab();
  show(null);
  await look();
}

const seen = (): void => {
  if (document.visibilityState === "visible") void look();
};

/** Keeps up with the person's other devices, for as long as the panel can be seen. */
export function keepUp(): () => void {
  seen();
  const timer = setInterval(seen, LOOK_AGAIN);
  document.addEventListener("visibilitychange", seen);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", seen);
  };
}

/** Asks the assistant something. While it is still working, this does nothing. */
export async function send(text: string): Promise<void> {
  const question = text.trim();
  if (question === "" || state.busy || !client) return;
  history.clear();
  problem = undefined;
  undone = false;
  stopped = false;
  mayWorkPage = true;
  set({ changes: 0 });
  const place = `(The person is on “${document.title}”, at ${window.location.pathname}${window.location.search})`;
  const about = [note, place].filter(Boolean).join("\n").slice(0, 2000);
  note = undefined;
  await client.sendMessage(question, { tab, note: about });
}

const say = (what: "stop" | "restart" | "here"): Promise<void> => tell(what, { threadId: chatId, tab }).catch(() => {});

/** Ends it, wherever it was started. */
export async function stop(): Promise<void> {
  turn.abort();
  client?.stop();
  draw();
  await say("stop");
  since = undefined;
  await look();
}

/** From now on, the steps on the page are done in this tab, on the page that is open in it. */
export async function continueHere(): Promise<void> {
  await say("here");
  since = undefined;
  await look();
}

export async function startAgain(): Promise<void> {
  history.clear();
  problem = undefined;
  undone = false;
  set({ onPage: false, changes: 0 });
  const forgotten = say("restart");
  show(null);
  await forgotten;
  since = undefined;
  await look();
}

/** Leaves the values as the assistant set them. */
export function keepChanges(): void {
  history.clear();
  set({ changes: 0 });
}

/** Puts back every value the assistant changed. What was saved or sent stays so. */
export async function undoChanges(): Promise<void> {
  const left = await history.undoSource("agent");
  history.clear();
  set({ changes: 0 });
  note = "(The person undid the values you set)";
  undone = left.length === 0;
  if (left.length > 0) problem = "Some values are no longer on the page, so they stay.";
  draw();
}
