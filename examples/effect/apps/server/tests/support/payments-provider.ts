import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type Reply = "respond" | "lose-response" | "hold" | "slow" | "decline";

/** A payment provider that honours idempotency keys, and can fail in the ways real ones do. */
export async function startPaymentsProvider() {
  const charges = new Map<string, string>();
  const replies: Reply[] = [];
  const refunds = new Map<string, string>();
  const held: { response: ServerResponse; id: string }[] = [];
  let requests = 0;
  let arrived = Promise.withResolvers<undefined>();

  // A charge in progress takes a second, or forever when held. The money moves either way.
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    requests += 1;
    const key = String(request.headers["idempotency-key"]);
    response.setHeader("content-type", "application/json");
    if (request.url === "/refunds") {
      const refund = refunds.get(key) ?? `re_${refunds.size + 1}`;
      refunds.set(key, refund);
      response.end(JSON.stringify({ id: refund }));
      return;
    }
    const reply = replies.shift() ?? "respond";
    if (reply === "decline") {
      arrived.resolve(undefined);
      response.writeHead(402).end(JSON.stringify({ reason: "insufficient funds" }));
      return;
    }
    const id = charges.get(key) ?? `ch_${charges.size + 1}`;
    charges.set(key, id);
    arrived.resolve(undefined);
    if (reply === "lose-response") response.destroy();
    else if (reply === "hold") held.push({ response, id });
    else {
      const send = () => response.end(JSON.stringify({ id }));
      if (reply === "slow") setTimeout(send, 1000);
      else send();
    }
  };

  const server = createServer(handle).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");

  return {
    url: `http://127.0.0.1:${address.port}`,
    /** What to do with the next requests, in order. The money moves in every case but "decline". */
    script: (...next: Reply[]) => {
      replies.push(...next);
      arrived = Promise.withResolvers<undefined>();
    },
    nextRequest: () => arrived.promise,
    /** Answers the requests held so far. */
    release: () => {
      for (const { response, id } of held.splice(0)) response.end(JSON.stringify({ id }));
    },
    charges: () => charges.size,
    refunds: () => refunds.size,
    requests: () => requests,
    stop: async () => {
      for (const { response } of held) response.destroy();
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
