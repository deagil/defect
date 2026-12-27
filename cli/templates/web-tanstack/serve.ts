// Runs the web app in production, after `build`. It sends the built files, draws the pages, and passes the
// paths in passed-on.json on to the server at API_URL, as the dev server does.
import { once } from "node:events";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, request as askOverHttp, type ServerResponse } from "node:http";
import { request as askOverHttps } from "node:https";
import { extname, join, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const here = import.meta.dirname;
const passedOn: string[] = JSON.parse(readFileSync(join(here, "passed-on.json"), "utf8"));

function serverAddress(): URL | undefined {
  if (passedOn.length === 0) return undefined;
  const address = process.env.API_URL ?? "";
  if (/^https?:\/\//.test(address) && URL.canParse(address)) return new URL(address);
  throw new Error("Set API_URL to the server's address, such as http://server.internal:3001");
}
const server = serverAddress();

// These are about one connection, so they are not passed on to the next.
const ONE_CONNECTION = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-connection",
  "te",
  "trailer",
  "upgrade",
];

/** The headers without those that are only for this connection. */
function forwardable(headers: IncomingMessage["headers"]): IncomingMessage["headers"] {
  const named = (headers.connection ?? "").split(",").map((name) => name.trim().toLowerCase());
  // How the body is framed stays, or a body of unknown length would be read as another request.
  const dropped = new Set([
    ...ONE_CONNECTION,
    ...named.filter((name) => !["transfer-encoding", "content-length"].includes(name)),
  ]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.has(name)));
}

/** Who sent a request. The server believes this only from the proxies in its TRUSTED_PROXIES. */
const forwardedFor = (request: IncomingMessage): string =>
  [request.headers["x-forwarded-for"], request.socket.remoteAddress].filter(Boolean).join(", ");

/** Passes a request on, and streams the answer back as it comes, which MCP and the assistant need. */
function passOn(request: IncomingMessage, response: ServerResponse, to: URL): Promise<void> {
  return new Promise((resolve, reject) => {
    const ask = to.protocol === "https:" ? askOverHttps : askOverHttp;
    const passed = ask(
      {
        protocol: to.protocol,
        hostname: to.hostname.replace(/^\[|\]$/g, ""),
        port: to.port,
        method: request.method,
        path: request.url,
        headers: { ...forwardable(request.headers), "x-forwarded-for": forwardedFor(request) },
        // The name to check the certificate against. The host header is the address people opened.
        ...(to.protocol === "https:" ? { servername: to.hostname } : {}),
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, forwardable(answer.headers));
        response.flushHeaders();
        pipeline(answer, response).then(resolve, reject);
      },
    );
    passed.on("error", reject);
    // Someone who leaves a stream open and goes away ends it on the server too.
    response.on("close", () => passed.destroy());
    request.pipe(passed);
  });
}

const TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".mjs": "text/javascript; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};
const SHRINKS = new Set([".css", ".html", ".js", ".json", ".map", ".mjs", ".svg", ".txt", ".webmanifest", ".xml"]);

type BuiltFile = { body: Buffer; small?: Buffer; type: string; cache: string };

/** The built files, by address. Read once, since a build does not change, so no request reaches the disk. */
function builtFiles(folder: string): Map<string, BuiltFile> {
  const names = readdirSync(folder, { recursive: true, encoding: "utf8" });
  return new Map(
    names
      .filter((name) => statSync(join(folder, name)).isFile())
      .map((name) => {
        const path = `/${name.split(sep).join("/")}`;
        const body = readFileSync(join(folder, name));
        const extension = extname(name);
        const file: BuiltFile = {
          body,
          type: TYPES[extension] ?? "application/octet-stream",
          // Vite puts a hash of the contents in these names, so a changed file has another address.
          cache: path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=300",
          ...(SHRINKS.has(extension) ? { small: gzipSync(body) } : {}),
        };
        return [path, file];
      }),
  );
}

function sendFile(request: IncomingMessage, response: ServerResponse, file: BuiltFile): void {
  const small = /\bgzip\b/.test(request.headers["accept-encoding"] ?? "") ? file.small : undefined;
  const body = small ?? file.body;
  response.writeHead(200, {
    "content-type": file.type,
    "content-length": body.length,
    "cache-control": file.cache,
    "x-content-type-options": "nosniff",
    ...(file.small ? { vary: "accept-encoding" } : {}),
    ...(small ? { "content-encoding": "gzip" } : {}),
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

/** Asks the built app for a page. */
async function sendPage(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const secure = String(request.headers["x-forwarded-proto"] ?? "").split(",")[0] === "https";
  const address = `${secure ? "https" : "http"}://${request.headers.host ?? "localhost"}${request.url}`;
  if (!URL.canParse(address)) {
    response.writeHead(400).end();
    return;
  }
  const gone = new AbortController();
  response.on("close", () => gone.abort());
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const each of [value ?? []].flat()) headers.append(name, each);
  }
  // For the calls to the server that the page makes.
  headers.set("x-forwarded-for", forwardedFor(request));
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const options: RequestInit & { duplex?: "half" } = { method: request.method ?? "GET", headers, signal: gone.signal };
  if (hasBody) Object.assign(options, { body: Readable.toWeb(request), duplex: "half" });
  const answer = await pages.fetch(new Request(address, options));
  const { "set-cookie": _joined, ...rest } = Object.fromEntries(answer.headers);
  const cookies = answer.headers.getSetCookie();
  // A page can hold what only one person may see, so nothing on the way keeps it unless the page allows that.
  const cache = { "cache-control": "private, no-cache" };
  response.writeHead(answer.status, { ...cache, ...rest, ...(cookies.length > 0 ? { "set-cookie": cookies } : {}) });
  if (!answer.body || request.method === "HEAD") {
    await answer.body?.cancel();
    response.end();
    return;
  }
  await pipeline(answer.body, response);
}

const log = (level: "info" | "error", message: string) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level, message }));

/** When a name has several addresses and none answers, the error's own message is empty. */
function describe(error: unknown): string {
  if (error instanceof AggregateError && !error.message) return error.errors.map(describe).join(", ");
  return error instanceof Error ? error.message : String(error);
}

const files = builtFiles(join(here, "dist/client"));
const built = pathToFileURL(join(here, "dist/server/server.js")).href;
const { default: pages }: { default: { fetch: (request: Request) => Response | Promise<Response> } } = await import(
  built
);

const web = createServer((request, response) => {
  const [path = "/"] = (request.url ?? "/").split("?");
  const toServer = server && passedOn.some((each) => path === each || path.startsWith(`${each}/`));
  const file = request.method === "GET" || request.method === "HEAD" ? files.get(path) : undefined;
  if (!toServer && file) {
    sendFile(request, response, file);
    return;
  }
  const answered = toServer ? passOn(request, response, server) : sendPage(request, response);
  answered.catch((error: unknown) => {
    // They closed the page, which is no fault.
    if (response.destroyed) return;
    log("error", `${request.method} ${path}: ${describe(error)}`);
    if (response.headersSent) response.destroy();
    else
      response
        .writeHead(toServer ? 502 : 500, { "content-type": "text/plain" })
        .end("Something went wrong. Try again.");
  });
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    log("info", `${signal} received, finishing requests in progress`);
    web.close(() => process.exit(0));
    // Streams can stay open for hours, so they are cut off.
    setTimeout(() => web.closeAllConnections(), 10_000).unref();
  });
}

const port = Number(process.env.PORT ?? 3000);
// Every address, over IPv6 too where there is any. HOST limits it to one.
web.listen({ port, ...(process.env.HOST ? { host: process.env.HOST } : {}) });
await once(web, "listening");
log("info", `listening on ${port}`);
