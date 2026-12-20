import { Effect } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actions } from "../actions/index.js";
import { runAction } from "../core/runner.js";
import type pg from "pg";

const generatedDir = join(dirname(fileURLToPath(import.meta.url)), "../generated");

export function mcpRoutes(opts: { pool: pg.Pool; testAuth: boolean }) {
  return HttpRouter.add("POST", "/mcp", () =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = (yield* request.json) as {
        id?: string | number | null;
        method: string;
        params?: { name?: string; arguments?: unknown };
      };
      if (body.method === "tools/list") {
        const tools = JSON.parse(readFileSync(join(generatedDir, "mcp-tools.json"), "utf8")) as unknown;
        return HttpServerResponse.jsonUnsafe({ jsonrpc: "2.0", id: body.id ?? null, result: tools });
      }
      if (body.method === "tools/call") {
        const actor = opts.testAuth ? request.headers["x-dstack-actor"] : undefined;
        const result = yield* Effect.promise(() =>
          runAction(opts.pool, actions, String(body.params?.name ?? ""), body.params?.arguments ?? {}, {
            actorId: typeof actor === "string" ? actor : null,
            requestId: crypto.randomUUID(),
            idempotencyKey: request.headers["idempotency-key"] ?? null,
          }),
        );
        return HttpServerResponse.jsonUnsafe({
          jsonrpc: "2.0",
          id: body.id ?? null,
          result: { content: [{ type: "text", text: JSON.stringify(result) }] },
        });
      }
      return HttpServerResponse.jsonUnsafe({
        jsonrpc: "2.0",
        id: body.id ?? null,
        error: { code: -32601, message: `Unknown method ${body.method}` },
      });
    }),
  );
}
