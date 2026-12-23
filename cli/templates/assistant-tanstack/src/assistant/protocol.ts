/** What goes between the panel and `/api/assistant`, which is `apps/server/src/surfaces/assistant.ts`. */

/** Something the model wants done. `action` is there when it is one of the app's actions. */
export type Call = {
  id: string;
  name: string;
  input: unknown;
  action?: { name: string; description: string; writes: boolean };
};
export type Line =
  | { type: "text"; text: string }
  | ({ type: "call" } & Call)
  /** `messages` is what the model said. It has to be sent back with the next step, unchanged. */
  | { type: "end"; messages: unknown[]; reason: string }
  | { type: "error"; message: string };

export type PageTool = { name: string; description: string; inputSchema: object };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function isLine(value: unknown): value is Line {
  if (!isObject(value)) return false;
  if (value.type === "text") return typeof value.text === "string";
  if (value.type === "call") return typeof value.id === "string" && typeof value.name === "string";
  if (value.type === "end") return Array.isArray(value.messages) && typeof value.reason === "string";
  return value.type === "error" && typeof value.message === "string";
}

const UNREACHABLE = "The assistant could not be reached. Try again.";

async function refusal(response: Response): Promise<string> {
  const answer: unknown = await response.json().catch(() => undefined);
  if (response.status === 413) return "This conversation has become too long. Start a new one.";
  if (isObject(answer) && isObject(answer.error) && typeof answer.error.message === "string") {
    return answer.error.message;
  }
  return UNREACHABLE;
}

/** Asks the model for its next step, and gives each line of the answer as it comes. */
export async function* nextStep(
  body: { messages: unknown[]; tools: PageTool[] },
  signal: AbortSignal,
): AsyncGenerator<Line> {
  const response = await fetch("/api/assistant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) throw new Error(await refusal(response));
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value = "" } = await reader.read();
    const lines = (rest + value).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const parsed: unknown = line === "" ? undefined : JSON.parse(line);
      if (isLine(parsed)) yield parsed;
    }
    if (done) return;
  }
}

/** Runs one of the app's actions, as the person who is signed in. The answer is what the model gets to read. */
export async function runAction(action: string, input: unknown, signal: AbortSignal) {
  const response = await fetch("/api/assistant/run", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ action, input }),
    signal,
  });
  const value: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  return { ok: response.ok, value };
}
