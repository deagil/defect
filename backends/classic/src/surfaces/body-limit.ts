import type { Context, MiddlewareHandler } from "hono";
import { err, MAX_BODY_BYTES } from "../core/result.js";
import { sendResult } from "./http.js";

/** How much of a refused upload is read and thrown away before the 413, and for how long. */
const DRAIN_BYTES = 16 * 1024 * 1024;
const DRAIN_MS = 5000;

const tooLarge = (c: Context) => sendResult(c, err("too_large", `The body must be at most ${MAX_BODY_BYTES} bytes`));

/**
 * Reads a streamed body, or returns undefined when it is over MAX_BODY_BYTES. An over-limit body is
 * still read to its end (up to DRAIN_BYTES or DRAIN_MS) before the caller answers. Answering first
 * would close the connection with the client's data still arriving, and the TCP reset that follows
 * can reach the client before the 413 does.
 */
async function readWithinLimit(body: ReadableStream<Uint8Array>): Promise<Uint8Array | undefined> {
  const reader = body.getReader();
  const started = Date.now();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size <= MAX_BODY_BYTES) {
      chunks.push(value);
    } else if (size > DRAIN_BYTES || Date.now() - started > DRAIN_MS) {
      await reader.cancel();
      return undefined;
    }
  }
  if (size > MAX_BODY_BYTES) return undefined;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Refuses a body over MAX_BODY_BYTES with a 413. A declared length that is too large is refused at once. */
export function bodyLimit(): MiddlewareHandler {
  return async (c, next) => {
    const body = c.req.raw.body;
    if (!body) return next();
    const declared = c.req.header("content-length");
    if (declared !== undefined && !c.req.header("transfer-encoding")) {
      return Number(declared) > MAX_BODY_BYTES ? tooLarge(c) : next();
    }
    const bytes = await readWithinLimit(body);
    if (!bytes) return tooLarge(c);
    // The original body is consumed, so rebuild the request from its parts.
    c.req.raw = new Request(c.req.raw.url, { method: c.req.raw.method, headers: c.req.raw.headers, body: bytes });
    return next();
  };
}
