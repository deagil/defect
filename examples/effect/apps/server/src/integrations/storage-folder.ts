// The storage service for development: a folder on this computer, behind the small part of S3's API that
// the app uses. `dev` runs it next to the server. So the app works as it does with a real service, with
// the same links, and there is nothing to install or sign up for.
import { createReadStream, createWriteStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { rename, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { log } from "../core/log.js";
import { signatureOf, storageSettings, type StorageSettings } from "../core/storage.js";
import { loadDotEnv } from "../env.js";

/** When a link stops working, in milliseconds. */
function expiry(query: URLSearchParams): number {
  const [, ...parts] = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(query.get("X-Amz-Date") ?? "") ?? [];
  const [year = 0, month = 0, day = 0, hour, minute, second] = parts.map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second) + Number(query.get("X-Amz-Expires")) * 1000;
}

async function answer(folder: string, settings: StorageSettings, request: IncomingMessage, response: ServerResponse) {
  // Pages come from another port, so the browser asks first. A real bucket needs the same rule.
  response.setHeader("access-control-allow-origin", "*");
  if (request.method === "OPTIONS") {
    response.setHeader("access-control-allow-methods", "GET, PUT");
    response.setHeader("access-control-allow-headers", "*");
    return response.writeHead(204).end();
  }
  const { method = "", headers } = request;
  const url = new URL(request.url ?? "/", `http://${headers.host}`);
  const sent = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, String(value)]));
  const signature = signatureOf(method, url, sent, settings);
  if (url.searchParams.get("X-Amz-Signature") !== signature) return response.writeHead(403).end("Wrong signature");
  if (!(expiry(url.searchParams) > Date.now())) return response.writeHead(403).end("The link has expired");

  // Encoded, a key is one plain file name, whatever it holds.
  const path = join(folder, encodeURIComponent(url.pathname));
  if (method === "PUT") {
    // Under another name until it is all there, as S3 shows no half-sent file.
    const partial = `${path}.${crypto.randomUUID()}`;
    try {
      await pipeline(request, createWriteStream(partial));
      await rename(partial, path);
    } finally {
      await rm(partial, { force: true });
    }
    return response.writeHead(200).end();
  }
  if (method === "DELETE") {
    await rm(path, { force: true });
    return response.writeHead(204).end();
  }
  if (method !== "GET") return response.writeHead(405).end();
  if (!existsSync(path)) return response.writeHead(404).end("No such file");
  for (const name of ["content-type", "content-disposition"]) {
    const value = url.searchParams.get(`response-${name}`);
    if (value) response.setHeader(name, value);
  }
  response.setHeader("content-length", (await stat(path)).size);
  return pipeline(createReadStream(path), response);
}

/** Serves the folder, making it if needed. It ignores itself, so that git never picks up the files. */
export function serveFolder(folder: string, settings: StorageSettings): Server {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, ".gitignore"), "*\n");
  return createServer((request, response) => {
    answer(folder, settings, request, response).catch((error: unknown) => {
      // Someone closed the page halfway through, or the disk is full.
      log("warn", "a file was not sent in full", { error });
      response.destroy();
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadDotEnv();
  const settings = Effect.runSync(storageSettings);
  const { hostname, port, href } = settings.url;
  if (["localhost", "127.0.0.1"].includes(hostname)) {
    const folder = join(import.meta.dirname, "../../.storage");
    serveFolder(folder, settings).listen(Number(port), hostname, () => {
      log("info", `keeping files in ${folder}`, { url: href });
    });
  } else {
    log("info", `files are at STORAGE_URL, so no folder is needed`, { url: href });
  }
}
