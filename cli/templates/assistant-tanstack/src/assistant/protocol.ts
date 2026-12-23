import {
  type AnyClientTool,
  type ChatPendingInterrupt,
  type ConnectConnectionAdapter,
  fetchServerSentEvents,
  type UIMessage,
} from "@tanstack/ai-client";

/** What goes between the panel and `/api/assistant`, which is `apps/server/src/surfaces/assistant.ts`. */

/** One of the app's actions, which the server runs. */
export type Action = { name: string; description: string; writes: boolean; label?: { running: string; done: string } };

/** Something the model wants done. `action` is there when it is one of the app's actions. */
export type Call = { id: string; name: string; input: unknown; action?: Action };

export type PageTool = AnyClientTool & { name: string; description: string };

/** The conversation as the server has it, which is the same for every device of the person's. */
export type Chat = {
  id: string;
  /** The tab that does the steps on the page. */
  tab: string;
  messages: UIMessage[];
  activeRun: { runId: string } | null;
  interrupts: { runId: string; pending: ChatPendingInterrupt[] } | null;
  /** Why the last answer is not there. */
  problem: string | null;
};
export type Latest = { since: string; chat: Chat | null; actions: Record<string, Action> };

const ADDRESS = "/api/assistant";
const UNREACHABLE = "The assistant could not be reached. Try again.";

/** An answer that is not what was asked for. `status` is 0 if there was none at all. */
export class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

async function answered(url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  if (response.ok) return response;
  // The connection to an answer that has begun is made again by itself after these.
  if (response.status >= 502) return response;
  const body: unknown = await response.json().catch(() => undefined);
  const known = isObject(body) && isObject(body.error) && typeof body.error.message === "string";
  throw new Refused(response.status, known ? String(Reflect.get(Object(body.error), "message")) : UNREACHABLE);
}

/** What went wrong, from an error that TanStack AI may have wrapped. */
export function refusal(error: unknown): Refused {
  for (let each = error; each instanceof Error; each = each.cause) if (each instanceof Refused) return each;
  return new Refused(0, UNREACHABLE);
}

const isLatest = (value: unknown): value is Latest =>
  isObject(value) && typeof value.since === "string" && "chat" in value && isObject(value.actions);

/** The conversation, or undefined if it is still as it was at `since`. */
export async function readLatest(since: string | undefined): Promise<Latest | undefined> {
  const response = await answered(since === undefined ? ADDRESS : `${ADDRESS}?since=${encodeURIComponent(since)}`);
  const latest: unknown = response.status === 204 ? undefined : await response.json();
  return isLatest(latest) ? latest : undefined;
}

/**
 * - `stop` ends what the assistant is doing, or waits for.
 * - `restart` forgets the conversation.
 * - `here` makes this tab the one that does the steps on the page.
 */
export async function tell(what: "stop" | "restart" | "here", body: { threadId: string; tab: string }): Promise<void> {
  await answered(`${ADDRESS}/${what}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const events = fetchServerSentEvents(ADDRESS, { fetchClient: answered });

/** How TanStack AI's client reaches the server. An answer whose connection breaks goes on from where it was. */
export const connection: ConnectConnectionAdapter = {
  ...events,
  // The server has the conversation, so what is new is enough. It is nothing new after a step or a yes.
  connect: (messages, data, signal, context) =>
    events.connect(context?.resume ? [] : messages.slice(-1), data, signal, context),
};
