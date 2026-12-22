import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type Reply = "respond" | "hold" | "slow";

/**
 * A payment provider with an address of its own, that honours idempotency keys. For tests that stop
 * the server in the middle of a charge. Others use `Payments.fake`.
 */
export async function startPaymentsProvider() {
  const charges = new Map<string, string>();
  const replies: Reply[] = [];
  const held: ServerResponse[] = [];
  let arrived = Promise.withResolvers<undefined>();

  // A charge in progress takes a second, or forever when held. The money moves either way.
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const key = String(request.headers["idempotency-key"]);
    response.setHeader("content-type", "application/json");
    const reply = replies.shift() ?? "respond";
    const id = charges.get(key) ?? `ch_${charges.size + 1}`;
    charges.set(key, id);
    arrived.resolve(undefined);
    const send = () => response.end(JSON.stringify({ id }));
    if (reply === "hold") held.push(response);
    else if (reply === "slow") setTimeout(send, 1000);
    else send();
  };

  const server = createServer(handle).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");

  return {
    url: `http://127.0.0.1:${address.port}`,
    /** What to do with the next requests, in order. */
    script: (...next: Reply[]) => {
      replies.push(...next);
      arrived = Promise.withResolvers<undefined>();
    },
    nextRequest: () => arrived.promise,
    charges: () => charges.size,
    stop: async () => {
      for (const response of held) response.destroy();
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
