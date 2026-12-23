import { useSyncExternalStore } from "react";
import { type Call, nextStep } from "./protocol";
import { elementOf } from "@ui-sdk/react/observe";
import { history, type Outcome, pageTools, runCall, titleOf, worksPage } from "./tools";

/**
 * The conversation, and the loop that works through it: ask the model, do what it asks for, tell it
 * how that went, and ask again until it has nothing left to do. It lives outside React, so that it
 * goes on while the assistant moves between pages. A reload keeps it, and closing the tab ends it.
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
  /** Values the assistant changed since the last question, and that can be put back. */
  changes: number;
};

/** The model's side of it. It only ever grows, because Claude refuses a history that was edited. */
type Messages = unknown[];

const KEPT = "assistant-conversation";
/** Enough for real work, and an end to a model that goes round in circles. */
const MOST_STEPS = 40;
const STOPPED: Outcome = { ok: false, value: "The person stopped you before this was done" };

const nobody: State = { person: undefined, entries: [], busy: false, onPage: false, changes: 0 };
let state = nobody;
let messages: Messages = [];
let turn = new AbortController();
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

function keep(): void {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify({ person: state.person, entries: state.entries, messages }));
  } catch {
    // Too long to keep. It goes on until the page is reloaded.
    sessionStorage.removeItem(KEPT);
  }
}

type Kept = { person: string; entries: Entry[]; messages: Messages };
const isKept = (value: unknown): value is Kept =>
  typeof value === "object" && value !== null && "person" in value && "entries" in value && "messages" in value;

function kept(person: string): Kept | undefined {
  const found: unknown = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
  return isKept(found) && found.person === person ? found : undefined;
}

/** Takes up this person's conversation. Someone else's, from before they signed in here, is dropped. */
export function continueAs(person: string): void {
  if (state.person === person) return;
  turn.abort();
  const found = kept(person);
  messages = found?.messages ?? [];
  // What was running when the page was reloaded did not finish.
  const entries = (found?.entries ?? []).map((entry) =>
    entry.type === "step" && entry.state === "running" ? { ...entry, state: "failed" as const } : entry,
  );
  set({ ...nobody, person, entries });
}

const newId = (): string => crypto.randomUUID();
const add = (entry: Entry): void => set({ entries: [...state.entries, entry] });
const change = (id: string, to: (entry: Entry) => Entry): void =>
  set({ entries: state.entries.map((entry) => (entry.id === id ? to(entry) : entry)) });

/** What can still be put back. A form that was sent and closed cannot. */
const countChanges = (): number =>
  history.entries().filter((entry) => entry.source === "agent" && !entry.reverted && elementOf(entry.ref)?.isConnected)
    .length;

async function perform(call: Call, signal: AbortSignal): Promise<Outcome> {
  if (signal.aborted) return STOPPED;
  const id = newId();
  add({ id, type: "step", title: titleOf(call), state: "running" });
  if (worksPage(call)) set({ onPage: true });
  const outcome = await runCall(call, signal).catch((error: unknown): Outcome => ({
    ok: false,
    value: error instanceof Error ? error.message : String(error),
  }));
  change(id, (entry) => (entry.type === "step" ? { ...entry, state: outcome.ok ? "done" : "failed" } : entry));
  set({ changes: countChanges() });
  return outcome;
}

/** One step of the model. Gives what it wants done, which is nothing once it is finished. */
async function step(signal: AbortSignal): Promise<Call[]> {
  const calls: Call[] = [];
  let writing: string | undefined;
  let finished = false;
  for await (const line of nextStep({ messages, tools: pageTools }, signal)) {
    if (line.type === "error") throw new Error(line.message);
    if (line.type === "text") {
      if (writing === undefined) {
        writing = newId();
        add({ id: writing, type: "assistant", text: "" });
      }
      change(writing, (entry) => (entry.type === "assistant" ? { ...entry, text: entry.text + line.text } : entry));
    } else if (line.type === "call") {
      calls.push(line);
      writing = undefined;
    } else {
      finished = true;
      if (line.reason === "content-filter") throw new Error("The assistant cannot help with that.");
      if (line.reason === "length") throw new Error("The answer became too long. Ask for something smaller.");
      messages = [...messages, ...line.messages];
    }
  }
  if (!finished) throw new Error("The connection was lost. Try again.");
  return calls;
}

async function work(signal: AbortSignal): Promise<void> {
  for (let steps = 0; steps < MOST_STEPS; steps += 1) {
    const calls = await step(signal);
    if (calls.length === 0) return;
    const content: object[] = [];
    // One at a time and in order, because one may move to the page that the next one works.
    for (const call of calls) {
      const { ok, value } = await perform(call, signal);
      content.push({ type: "tool-result", id: call.id, name: call.name, isFailure: !ok, result: value ?? null });
    }
    // Also after a stop, because every call needs an answer before the model can go on.
    messages = [...messages, { role: "tool", content }];
    keep();
    if (signal.aborted) return;
  }
  throw new Error("That took more steps than expected, so the assistant stopped. Tell it to go on, or ask for less.");
}

async function run(): Promise<void> {
  turn = new AbortController();
  const { signal } = turn;
  const from = messages.length;
  set({ busy: true });
  try {
    await work(signal);
  } catch (error) {
    // Without an answer, the model never saw the question. Asking again must not send it twice.
    if (messages.length === from && !signal.aborted) messages = messages.slice(0, -1);
    if (!signal.aborted) {
      add({ id: newId(), type: "problem", text: error instanceof Error ? error.message : String(error) });
    }
  }
  // Someone else may have signed in while it was running.
  if (signal !== turn.signal) return;
  set({ busy: false, onPage: false, changes: countChanges() });
  keep();
}

/** Asks the assistant something. While it is still working, this does nothing. */
export async function send(text: string): Promise<void> {
  const question = text.trim();
  if (question === "" || state.busy) return;
  history.clear();
  set({ changes: 0 });
  add({ id: newId(), type: "person", text: question });
  const place = `(The person is on “${document.title}”, at ${window.location.pathname}${window.location.search})`;
  const content = [
    { type: "text", text: place },
    { type: "text", text: question },
  ];
  messages = [...messages, { role: "user", content }];
  await run();
}

export const stop = (): void => turn.abort();

export function startAgain(): void {
  turn.abort();
  // The one that was running sees that it is no longer the current turn, and adds nothing.
  turn = new AbortController();
  messages = [];
  history.clear();
  set({ entries: [], busy: false, onPage: false, changes: 0 });
  sessionStorage.removeItem(KEPT);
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
  messages = [
    ...messages,
    { role: "user", content: [{ type: "text", text: "(The person undid the values you set)" }] },
  ];
  if (left.length > 0)
    add({ id: newId(), type: "problem", text: "Some values are no longer on the page, so they stay." });
  else add({ id: newId(), type: "step", title: "Undone", state: "done" });
  keep();
}
