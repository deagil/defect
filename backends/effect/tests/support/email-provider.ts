import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";

const Request = z.object({
  from: z.string(),
  to: z.tuple([z.email()]),
  subject: z.string(),
  html: z.string(),
  text: z.string(),
});
export type Received = z.infer<typeof Request>;

/** What to do with a request: send, send but lose the answer, be down, or refuse it. */
type Reply = "send" | "lose the answer" | "be down" | "refuse";

const inboxes = new Map<string, Received[]>();
const replies = new Map<string, Reply[]>();
const attempts = new Map<string, number>();
const ids = new Map<string, string>();

async function bodyOf(request: IncomingMessage): Promise<Received> {
  let text = "";
  for await (const chunk of request) text += String(chunk);
  return Request.parse(JSON.parse(text));
}

/** Stands in for Resend, which remembers idempotency keys and does not send a repeat again. */
async function start(): Promise<string> {
  const server = createServer((request, response) => {
    void bodyOf(request).then((email) => {
      const [to] = email.to;
      attempts.set(to, (attempts.get(to) ?? 0) + 1);
      const reply = replies.get(to)?.shift() ?? "send";
      const answer = (status: number, body: object) => {
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      };
      if (reply === "be down") return answer(503, { name: "service_unavailable", message: "down" });
      if (reply === "refuse") return answer(422, { name: "validation_error", message: `not an address: ${to}` });
      const key = String(request.headers["idempotency-key"]);
      if (!ids.has(key)) {
        ids.set(key, `em_${ids.size + 1}`);
        inboxes.set(to, [...(inboxes.get(to) ?? []), email]);
      }
      if (reply === "lose the answer") return response.destroy();
      return answer(200, { id: ids.get(key) });
    });
  }).listen(0, "127.0.0.1");
  // Runs for as long as the tests do, without keeping them running.
  server.unref();
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}`;
}

let running: Promise<string> | undefined;

/** Settings that make a server send its email here. */
export async function emailSettings() {
  running ??= start();
  return { RESEND_API_KEY: "re_test", RESEND_URL: await running, EMAIL_FROM: "Tests <tests@example.com>" };
}

/** What to do with the next requests for this address, in order. After them, email is sent. */
export function scriptReplies(address: string, ...next: Reply[]): void {
  replies.set(address, next);
}

export const inbox = (address: string): Received[] => inboxes.get(address) ?? [];
export const attemptsFor = (address: string): number => attempts.get(address) ?? 0;

/** Checks every 50 ms until it is so. The hook or test that waits has a time limit of its own. */
export async function waitUntil(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}

/** Waits for an email to this address with these words in its subject, and gives what matches in it. */
async function findIn(address: string, subject: string, pattern: RegExp): Promise<string> {
  let found: string | undefined;
  await waitUntil(() => {
    const email = inbox(address).findLast((each) => each.subject.includes(subject));
    found = pattern.exec(email?.text ?? "")?.[0];
    return found !== undefined;
  });
  return found ?? "";
}

export const linkFor = async (address: string, subject: string): Promise<URL> =>
  new URL(await findIn(address, subject, /https?:\/\/\S+/));

/** The code in the last sign-in email to this address. */
export const codeFor = (address: string): Promise<string> => findIn(address, "sign-in code", /^\d{6}$/m);
