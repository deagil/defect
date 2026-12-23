import { useSyncExternalStore } from "react";

/** What the assistant wants to do that the person has to agree to first. */
export type Question = { id: string; text: string; detail?: string; answer: (yes: boolean) => void };

const listeners = new Set<() => void>();
let question: Question | undefined;

function set(next: Question | undefined): void {
  question = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useQuestion = (): Question | undefined =>
  useSyncExternalStore(
    subscribe,
    () => question,
    () => undefined,
  );

/** Asks in the panel, and waits. Stopping the assistant is a no. */
export function askPerson(text: string, signal: AbortSignal, detail?: string): Promise<boolean> {
  question?.answer(false);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const answer = (yes: boolean) => {
      signal.removeEventListener("abort", no);
      set(undefined);
      resolve(yes);
    };
    const no = () => answer(false);
    signal.addEventListener("abort", no);
    set({ id: crypto.randomUUID(), text, answer, ...(detail === undefined ? {} : { detail }) });
  });
}
