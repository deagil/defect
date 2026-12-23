import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import { z } from "zod";

const Asked = z.looseObject({
  model: z.string(),
  system: z.unknown(),
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
  tools: z.array(z.looseObject({ name: z.string() })),
});
export type Asked = z.infer<typeof Asked>;

/** What the model answers with, in the order it says it. */
export type Block =
  | { type: "thinking"; signature: string }
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: object }
  /** Says nothing until this is over, as a model that thinks does. */
  | { type: "wait"; until: Promise<unknown> };

const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

type Said = Exclude<Block, { type: "wait" }>;

function startOf(block: Said): object {
  if (block.type === "thinking") return { type: "thinking", thinking: "", signature: "" };
  if (block.type === "text") return { type: "text", text: "" };
  return { ...block, input: {} };
}

function deltaOf(block: Said): object {
  if (block.type === "thinking") return { type: "signature_delta", signature: block.signature };
  if (block.type === "text") return { type: "text_delta", text: block.text };
  return { type: "input_json_delta", partial_json: JSON.stringify(block.input) };
}

type Event = { type: string } & Record<string, unknown>;

async function* eventsOf(blocks: Block[]): AsyncGenerator<Event> {
  const stopped = blocks.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn";
  const message = { id: "msg_1", type: "message", role: "assistant", model: "claude-test", content: [], usage };
  yield { type: "message_start", message: { ...message, stop_reason: null, stop_sequence: null } };
  let index = 0;
  for (const block of blocks) {
    if (block.type === "wait") {
      await block.until;
      continue;
    }
    yield { type: "content_block_start", index, content_block: startOf(block) };
    yield { type: "content_block_delta", index, delta: deltaOf(block) };
    yield { type: "content_block_stop", index };
    index += 1;
  }
  yield { type: "message_delta", delta: { stop_reason: stopped, stop_sequence: null }, usage };
  yield { type: "message_stop" };
}

type Answer = Block[] | number;

/** Stands in for Claude's API: gives the answers in turn, and keeps what it was asked. A number is a refusal. */
export async function modelProvider(answers: Answer[] = []) {
  const asked: Asked[] = [];
  const left = [...answers];
  const server = createServer((request, response) => {
    void text(request).then(async (body) => {
      asked.push(Asked.parse(JSON.parse(body)));
      const answer = left.shift() ?? 500;
      if (typeof answer === "number") {
        response.writeHead(answer, { "content-type": "application/json" });
        response.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "no" } }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      for await (const event of eventsOf(answer)) {
        response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
      response.end();
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port available");
  return {
    url: `http://127.0.0.1:${address.port}`,
    asked,
    willSay: (...more: Answer[]) => void left.push(...more),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
