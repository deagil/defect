import { useSyncExternalStore } from "react";
import type * as Real from "@/assistant/conversation";
import type { Entry } from "@/assistant/parts";
import { startTour } from "@/assistant/point";
import type { Question } from "@/assistant/question";
import type { Step } from "@/assistant/steps";
import { runCommand } from "@/shell/commands";
import * as here from "./conversation";

/**
 * A scripted conversation in place of the real one. It opens with steps to unfold and a question to answer.
 * What someone sends gets a theme switch, a tour or that question again, by the words in it.
 */
type State = {
  person: string | undefined;
  entries: Entry[];
  busy: boolean;
  onPage: boolean;
  elsewhere: boolean;
  approval: Question | undefined;
  changes: number;
};
let next = 0;
const id = () => `e${(next += 1)}`;
const said = (type: "person" | "assistant", text: string): Entry => ({ id: id(), type, text });
const step = (rest: Omit<Step, "id" | "type">): Step => ({ id: id(), type: "step", ...rest });
const invitation = { email: "dorothy@example.com", role: "member", projects: ["Spring launch"], sendEmail: true };

const listed = {
  area: "files",
  input: { status: "late" },
  output: {
    projects: [
      { name: "Spring launch", owner: "Grace Hopper", dueAt: "2027-01-03" },
      { name: "Price list", owner: "Alan Turing", dueAt: "2026-12-18" },
    ],
  },
};
const opening = (): Entry[] => [
  said("person", "Which projects are late, and who can help?"),
  step({ title: "Listed projects", state: "done", ...listed }),
  step({ title: "Listed roles", area: "roles", state: "done", output: ["admin", "member", "guest"] }),
  step({ title: "Opened a page", area: "command", state: "done" }),
  said(
    "assistant",
    "Two are late: Spring launch, due 3 January, and Price list, due 18 December. Grace has both launches this month, so Spring launch needs another pair of hands.",
  ),
  said("person", "Rename the price list to 2027 prices, and invite Dorothy to help Grace."),
  step({
    title: "Renamed a project",
    area: "files",
    state: "done",
    writes: true,
    input: { name: "Price list", newName: "2027 prices" },
    output: { name: "2027 prices", updatedAt: "2026-12-23T10:42:00Z" },
  }),
];
const asking = (): Question => ({
  id: id(),
  text: "Invites someone to the organisation by email.",
  input: invitation,
  answer: (yes) => void answered(yes),
});

const phone = window.matchMedia("(width < 40rem)");
const quiet = { person: "ada", busy: false, onPage: false, elsewhere: false, approval: undefined, changes: 0 };
// On a phone a question takes the place of the panel, so there it comes once something is sent.
const begin = (): State =>
  phone.matches
    ? { ...quiet, entries: [...opening(), said("assistant", "It is renamed. Shall I send Dorothy the invitation?")] }
    : { ...quiet, entries: opening(), busy: true, approval: asking() };
let state = begin();
let untouched = true;
phone.addEventListener("change", () => {
  if (untouched) set(begin());
});
const listeners = new Set<() => void>();
const set = (change: Partial<State>) => {
  state = { ...state, ...change };
  at += 1;
  for (const listener of [...listeners, ...news]) listener();
};

/** What another style needs to show the same conversation. */
type Talk = { entries: Entry[]; busy: boolean; asks: boolean; /** Goes up with every change. */ at: number };
let at = 0;
const news = new Set<() => void>();
export const onTalk = (listener: () => void) => void news.add(listener);
export const talk = (): Talk => ({
  entries: state.entries,
  busy: state.busy,
  asks: state.approval !== undefined,
  at,
});
export const isTalk = (value: unknown): value is Talk =>
  typeof value === "object" && value !== null && "entries" in value && Array.isArray(value.entries);

/** Goes on from here. What this one was still going to say is dropped, because the other one says it. */
export function restore({ entries, busy, asks, at: theirs }: Talk): void {
  if (theirs <= at) return;
  at = theirs;
  turn += 1;
  untouched = false;
  const approval = asks ? (state.approval ?? asking()) : undefined;
  state = { ...state, entries, busy, approval };
  for (const listener of listeners) listener();
}

const add = (...entries: Entry[]) => set({ entries: [...state.entries, ...entries] });
const settle = (change: Partial<Step>) =>
  set({
    entries: state.entries.map((each, index) =>
      index === state.entries.length - 1 && each.type === "step" ? { ...each, ...change } : each,
    ),
  });

/** Goes up when the person stops it or starts again, which ends what is still to come. */
let turn = 0;
const wait = (ms: number) => {
  const mine = turn;
  return new Promise<void>((resolve) =>
    setTimeout(() => {
      if (mine === turn) resolve();
    }, ms),
  );
};

async function answered(yes: boolean): Promise<void> {
  untouched = false;
  const about = { area: "org", writes: true, input: invitation };
  if (!yes) {
    set({ approval: undefined });
    add(step({ title: "Inviting someone", state: "refused", ...about }));
    await wait(900);
    add(said("assistant", "Then I leave it. Dorothy is not invited."));
    set({ busy: false });
    return;
  }
  set({ approval: undefined, busy: true });
  add(step({ title: "Inviting someone", state: "running", ...about }));
  await wait(1600);
  settle({
    title: "Invited someone",
    state: "done",
    output: { email: invitation.email, expiresAt: "2026-12-30T10:45:00Z" },
  });
  await wait(900);
  add(said("assistant", "Dorothy is invited as a member, and has a week to accept."));
  set({ busy: false });
}

export const useConversation = (): State =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );

export async function send(text: string): Promise<void> {
  untouched = false;
  turn += 1;
  set({ approval: undefined, busy: true });
  add(said("person", text));
  await wait(900);
  if (/dark|light/i.test(text)) {
    add(step({ title: "Switching the theme", area: "command", state: "running" }));
    await wait(700);
    await runCommand("ui.theme", {}, "agent");
    settle({ title: "Switched the theme", state: "done" });
    add(said("assistant", "Done. Ask again to switch back."));
    set({ busy: false });
    return;
  }
  if (/page|show|tour|where/i.test(text)) {
    await runCommand("ui.navigate", { to: "/projects" }, "agent");
    add(
      step({ title: "Opened a page", area: "command", state: "done" }),
      step({ title: "Showing you round", area: "page", state: "running" }),
    );
    set({ onPage: true });
    await wait(500);
    const seen = await startTour([
      { spot: "status", title: "Pick what to see", text: "These show one kind of project at a time." },
      { spot: "projects", title: "Your projects", text: "Press one to see its details beside the list." },
      { spot: "new", title: "Start another", text: "This asks for a name and who runs it." },
    ]);
    settle({ title: "Showed you round", state: seen ? "done" : "refused" });
    add(said("assistant", "That is this page. You can do all of it yourself, or ask me."));
    set({ busy: false, onPage: false });
    return;
  }
  add(step({ title: "Listing projects", state: "running", ...listed, output: undefined }));
  await wait(1200);
  settle({ title: "Listed projects", state: "done", output: listed.output });
  await wait(700);
  add(said("assistant", "This is a preview, so my answers are made up. Here is how it looks when I need your yes."));
  await wait(500);
  set({ approval: asking() });
}
export const stop = async () => {
  untouched = false;
  turn += 1;
  set({ busy: false, onPage: false, approval: undefined });
};
export const startAgain = async () => {
  untouched = false;
  turn += 1;
  set({ ...quiet, entries: [] });
};
export const continueAs = async () => {};
export const continueHere = async () => {};
export const keepUp = () => () => {};
export const keepChanges = () => {};
export const undoChanges = async () => {};

// Stops the build when the panel needs something of the real one that this does not have.
here satisfies typeof Real;
