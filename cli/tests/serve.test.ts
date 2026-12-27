// Run with: pnpm test:repo
// Starts the web app's production server on a small made-up build, with a stand-in for the server behind it.
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, request, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const template = join(import.meta.dirname, "../templates/web-tanstack");
const PAGES = `export default { fetch: async (request) => {
  const url = new URL(request.url);
  if (url.pathname === "/breaks") throw new Error("a fault in a page");
  const headers = new Headers({ "content-type": "text/html" });
  headers.append("set-cookie", "a=1");
  headers.append("set-cookie", "b=2");
  if (url.pathname === "/same-for-all") headers.set("cache-control", "public, max-age=60");
  return new Response("<html>" + request.method + " " + url.href + " " + (await request.text()) + " for " + request.headers.get("x-forwarded-for"), { headers });
} };`;

type Answer = { status: number; headers: IncomingMessage["headers"]; body: string };

/** Node's own client, because fetch tidies up addresses that a hostile caller would send as they are. */
function send(port: number, path: string, options: { method?: string; headers?: object; body?: string } = {}) {
  return new Promise<Answer>((resolve, reject) => {
    const { body, headers = {}, method = "GET" } = options;
    const asked = request({ port, path, method, headers: { ...headers } }, async (answer) => {
      const parts: Buffer[] = [];
      for await (const part of answer) parts.push(Buffer.from(part));
      resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(parts).toString() });
    });
    asked.on("error", reject);
    asked.end(body);
  });
}

const portOf = (server: Server): number => {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the server has no port");
  return address.port;
};

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, "listening");
  const port = portOf(server);
  server.close();
  return port;
}

const hasBun = spawnSync("bun", ["--version"]).status === 0;

for (const runtime of hasBun ? ["node", "bun"] : ["node"]) {
  void describe(`the web app in production, on ${runtime}`, () => {
    let app: string;
    let web: ChildProcess;
    let port: number;
    let behind: Server;
    let streamEnded: Promise<unknown>;

    before(async () => {
      app = mkdtempSync(join(tmpdir(), "defect-serve-"));
      cpSync(join(template, "serve.ts"), join(app, "serve.ts"));
      cpSync(join(template, "passed-on.json"), join(app, "passed-on.json"));
      writeFileSync(join(app, "package.json"), '{ "type": "module" }');
      mkdirSync(join(app, "dist/server"), { recursive: true });
      mkdirSync(join(app, "dist/client/assets"), { recursive: true });
      writeFileSync(join(app, "dist/server/server.js"), PAGES);
      writeFileSync(join(app, "dist/client/assets/app-1a2b.js"), "console.log(1);".repeat(100));
      writeFileSync(join(app, "dist/client/robots.txt"), "User-agent: *");

      const { promise, resolve: ended } = Promise.withResolvers<boolean>();
      streamEnded = promise;
      behind = createServer(async (asked, answer) => {
        if (asked.url === "/mcp") {
          answer.writeHead(200, { "content-type": "text/event-stream" }).write("data: first\n\n");
          answer.on("close", () => ended(true));
          return;
        }
        const parts: Buffer[] = [];
        for await (const part of asked) parts.push(Buffer.from(part));
        answer.writeHead(asked.url === "/api/none" ? 404 : 200, { "set-cookie": ["c=3", "d=4"] });
        answer.end(JSON.stringify({ url: asked.url, headers: asked.headers, body: Buffer.concat(parts).toString() }));
      }).listen(0);
      await once(behind, "listening");

      port = await freePort();
      web = spawn(runtime, ["serve.ts"], {
        cwd: app,
        env: { ...process.env, PORT: String(port), API_URL: `http://localhost:${portOf(behind)}` },
        stdio: ["ignore", "pipe", "inherit"],
      });
      if (web.stdout) await once(web.stdout, "data");
    });
    after(() => {
      web.kill("SIGKILL");
      behind.closeAllConnections();
      behind.close();
      rmSync(app, { recursive: true });
    });

    void it("sends built files, and keeps those whose name changes with their contents", async () => {
      const script = await send(port, "/assets/app-1a2b.js", { headers: { "accept-encoding": "gzip, br" } });
      assert.equal(script.status, 200);
      assert.equal(script.headers["content-encoding"], "gzip");
      assert.match(script.headers["content-type"] ?? "", /javascript/);
      assert.match(script.headers["cache-control"] ?? "", /immutable/);
      const robots = await send(port, "/robots.txt");
      assert.equal(robots.body, "User-agent: *");
      assert.doesNotMatch(robots.headers["cache-control"] ?? "", /immutable/);
      const head = await send(port, "/robots.txt", { method: "HEAD" });
      assert.deepEqual([head.headers["content-length"], head.body], ["13", ""]);
    });

    void it("sends no other file", async () => {
      for (const path of [
        "/../serve.ts",
        "/assets/../../../package.json",
        "/%2e%2e/serve.ts",
        "/dist/server/server.js",
      ]) {
        assert.match((await send(port, path)).body, /^<html>GET/, path);
      }
    });

    void it("draws pages, at the address people opened", async () => {
      const page = await send(port, "/tools?sort=new", {
        headers: { host: "garden.example", "x-forwarded-proto": "https" },
      });
      assert.equal(page.headers["cache-control"], "private, no-cache");
      assert.equal((await send(port, "/same-for-all")).headers["cache-control"], "public, max-age=60");
      assert.match(page.body, /GET https:\/\/garden\.example\/tools\?sort=new/);
      assert.deepEqual(page.headers["set-cookie"], ["a=1", "b=2"]);
      // The calls that the page makes to the server count for the visitor.
      const from = { "x-forwarded-for": "203.0.113.7" };
      assert.match(
        (await send(port, "/", { headers: from })).body,
        / for 203\.0\.113\.7, (::ffff:127\.0\.0\.1|127\.0\.0\.1|::1)$/,
      );
      // An address with two slashes names another site, if it is read as a link.
      assert.match(
        (await send(port, "//evil.example/", { headers: { host: "garden.example" } })).body,
        /garden\.example/,
      );
      assert.match((await send(port, "/form", { method: "POST", body: "x=1" })).body, /POST .*x=1/);
    });

    void it("passes the server's paths on, with who is asking", async () => {
      const sent = {
        host: "garden.example",
        "x-forwarded-for": "203.0.113.7",
        connection: "x-secret",
        "x-secret": "1",
      };
      const answer = await send(port, "/api/v1/things?a=1", { method: "POST", headers: sent, body: "hello" });
      const seen = JSON.parse(answer.body);
      assert.deepEqual([seen.url, seen.body, seen.headers.host], ["/api/v1/things?a=1", "hello", "garden.example"]);
      assert.match(seen.headers["x-forwarded-for"], /^203\.0\.113\.7, .*127\.0\.0\.1$|^203\.0\.113\.7, ::1$/);
      assert.equal(seen.headers["x-secret"], undefined);
      assert.deepEqual(answer.headers["set-cookie"], ["c=3", "d=4"]);
      assert.equal((await send(port, "/api/none")).status, 404);
      // Pages of the web app's own that only start with the same letters.
      for (const path of ["/apiary", "/mcp-guide", "/docs-for-agents"]) {
        assert.match((await send(port, path)).body, /^<html>/, path);
      }
    });

    void it("keeps a body of unknown length apart from the next request", async () => {
      const body = "GET /api/smuggled HTTP/1.1\r\nhost: a\r\n\r\n";
      const headers = { "transfer-encoding": "chunked", connection: "transfer-encoding" };
      const answer = await send(port, "/api/x", { method: "DELETE", headers, body });
      assert.equal(JSON.parse(answer.body).body, body);
    });

    void it("streams an answer as it comes, and ends it when the reader leaves", async () => {
      const reader = connect(port, "127.0.0.1");
      reader.write("GET /mcp HTTP/1.1\r\nhost: a\r\n\r\n");
      let seen = "";
      while (!seen.includes("data: first")) seen += String((await once(reader, "data"))[0]);
      reader.destroy();
      assert.equal(await streamEnded, true);
    });

    void it("answers a fault without showing it, and goes on", async () => {
      const broken = await send(port, "/breaks");
      assert.equal(broken.status, 500);
      assert.doesNotMatch(broken.body, /a fault in a page/);
      assert.equal((await send(port, "/")).status, 200);
    });

    void it("says in its log why the server cannot be reached, and not to the visitor", async () => {
      let logged = "";
      web.stdout?.on("data", (part) => (logged += part));
      behind.close();
      behind.closeAllConnections();
      const answer = await send(port, "/api/gone");
      assert.equal(answer.status, 502);
      assert.doesNotMatch(answer.body, /connect/i);
      while (!logged.includes("\n")) await once(web.stdout ?? web, "data");
      assert.match(logged, /GET \/api\/gone: [^"]*connect/i);
    });

    void it("stops when asked to", async () => {
      web.kill("SIGTERM");
      const [code] = await once(web, "exit");
      assert.equal(code, 0);
    });
  });
}

void describe("the web app in production, with no address for the server", () => {
  let started: SpawnSyncReturns<string>;
  before(() => {
    const { API_URL: _unset, ...env } = process.env;
    started = spawnSync("node", [join(template, "serve.ts")], { env, encoding: "utf8" });
  });

  void it("does not start, and says what is missing", () => {
    assert.notEqual(started.status, 0);
    assert.match(started.stderr, /Set API_URL/);
  });
});
