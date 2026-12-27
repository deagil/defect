import { Effect, Layer, Schema } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { WorkflowEngine } from "effect/workflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { CurrentRequest } from "../../src/core/context.js";
import { permission } from "../../src/core/record-access.js";
import { createAuth } from "../../src/auth.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { httpRoutes } from "../../src/surfaces/http.js";
// defect:multi-tenant
import { addOrg } from "../support/access.js";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

const Status = Schema.Literals(["open", "paid"]);
const find = {
  status: Schema.optionalKey(Schema.Array(Status)),
  limit: Schema.optionalKey(Schema.Int),
  late: Schema.optionalKey(Schema.Boolean),
};
const Found = Schema.Struct({ statuses: Schema.Array(Status), limit: Schema.Int, late: Schema.Boolean });
const found = ({
  status = [],
  limit = 0,
  late = false,
}: {
  status?: readonly ("open" | "paid")[];
  limit?: number;
  late?: boolean;
}) => Effect.succeed({ statuses: status, limit, late });

class Locked extends Schema.TaggedError<Locked, { readonly brand: unique symbol }>()(
  "Locked",
  { message: Schema.String, until: Schema.String },
  { httpApiStatus: 423 },
) {}

const actions = actionRegistry([
  defineAction({
    name: "bills.find",
    kind: "read",
    http: "GET /bills",
    access: "public",
    description: "x",
    input: Schema.Struct(find),
    output: Found,
    handler: found,
  }),
  defineAction({
    name: "bills.get",
    kind: "read",
    http: "GET /bills/:billId",
    access: "public",
    description: "x",
    input: Schema.Struct({ billId: Schema.String }),
    output: Schema.Struct({ billId: Schema.String }),
    handler: ({ billId }) => Effect.succeed({ billId }),
  }),
  defineAction({
    name: "bills.pay",
    kind: "write",
    http: "POST /bills/:billId/pay",
    access: permission("bills.pay"),
    description: "x",
    input: Schema.Struct({ billId: Schema.String, note: Schema.optionalKey(Schema.String) }),
    output: Schema.Struct({ billId: Schema.String, note: Schema.NullOr(Schema.String) }),
    errors: [Locked],
    handler: function* ({ billId, note }) {
      if (billId === "locked") return yield* new Locked({ message: "Locked", until: "Monday" });
      return yield* Effect.succeed({ billId, note: note ?? null });
    },
  }),
  defineAction({
    name: "bills.delete",
    kind: "write",
    http: "DELETE /bills/:billId",
    access: "public",
    description: "x",
    input: Schema.Struct({ billId: Schema.String }),
    output: Schema.Void,
    handler: () => Effect.void,
  }),
  defineAction({
    name: "readers.get",
    kind: "read",
    http: "GET /reader",
    access: "public",
    description: "x",
    input: Schema.Struct({}),
    output: Schema.Struct({ actorId: Schema.NullOr(Schema.String) }),
    handler: function* () {
      const { actorId } = yield* CurrentRequest;
      return { actorId };
    },
  }),
]);

/** The two reads again, written the way Effect's documentation writes them. */
const Bills = HttpApiGroup.make("bills").add(
  HttpApiEndpoint.get("find", "/api/v1/bills", { query: find, success: Found }),
  HttpApiEndpoint.get("get", "/api/v1/bills/:billId", {
    params: { billId: Schema.String },
    success: Schema.Struct({ billId: Schema.String }),
  }),
);
const Api = HttpApi.make("api").add(Bills);
const byHand = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(
    HttpApiBuilder.group(Api, "bills", (handlers) =>
      handlers
        .handle("find", ({ query }) => found(query))
        .handle("get", ({ params }) => Effect.succeed({ billId: params.billId })),
    ),
  ),
  Layer.provide(HttpServer.layerServices),
);

const payer = () => ({ "x-defect-actor": "payer", "idempotency-key": crypto.randomUUID() });

describe("routes made from actions", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  const serve = () => {
    const auth = createAuth(pool, "x".repeat(32), "http://localhost");
    const options = {
      auth,
      testAuth: true,
      actions,
      // defect:multi-tenant
      pool,
      // defect:end multi-tenant
    };
    return HttpRouter.toWebHandler(
      httpRoutes(options).pipe(
        Layer.provideMerge(Layer.mergeAll(databaseLayer(database.url), WorkflowEngine.layerMemory)),
        Layer.provide(HttpServer.layerServices),
      ),
      { disableLogger: true },
    );
  };
  let made: ReturnType<typeof serve>;
  const plain = HttpRouter.toWebHandler(byHand, { disableLogger: true });

  const send = async (method: string, path: string, headers: Record<string, string> = {}, body?: string) => {
    const response = await made.handler(
      new Request(`http://localhost/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body }) }),
    );
    const text = await response.text();
    const answer: unknown = text === "" ? null : JSON.parse(text);
    return { status: response.status, body: answer };
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(
      `INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ('payer', 'payer', 'payer@example.com', true, now(), now())`,
    );
    await pool.query("INSERT INTO defect.permission VALUES ('bills.pay')");
    // defect:multi-tenant
    await addOrg(pool, "org", ["payer"]);
    await pool.query(
      "INSERT INTO defect.permission_grants (org_id, actor_id, permission) VALUES ('org', 'payer', 'bills.pay')",
    );
    // defect:end multi-tenant
    // defect:single-tenant
    // await pool.query("INSERT INTO defect.permission_grants (actor_id, permission) VALUES ('payer', 'bills.pay')");
    // defect:end single-tenant
    made = serve();
  });
  afterAll(async () => {
    await made.dispose();
    await plain.dispose();
    await pool.end();
    await database.drop();
  });

  it("tells a public action who is signed in, and runs it for strangers", async () => {
    const auth = createAuth(pool, "x".repeat(32), "http://localhost");
    const joined = await auth.api.signUpEmail({
      body: { email: "reader@example.com", password: "a-long-password", name: "Reader" },
      returnHeaders: true,
    });
    const cookie = joined.headers
      .getSetCookie()
      .map((each) => each.split(";")[0])
      .join("; ");
    expect(await send("GET", "/reader", { cookie })).toEqual({
      status: 200,
      body: { actorId: joined.response.user.id },
    });
    expect(await send("GET", "/reader")).toEqual({ status: 200, body: { actorId: null } });
    const forged = "better-auth.session_token=made-up.signature";
    expect(await send("GET", "/reader", { cookie: forged })).toEqual({ status: 200, body: { actorId: null } });
  });

  it.each([
    "/bills",
    "/bills?status=open",
    "/bills?status=open&status=paid&limit=20&late=true",
    "/bills?limit=-3&late=false",
    "/bills/a%20b%2Fc",
  ])("answers GET %s as an endpoint written by hand does", async (path) => {
    const expected = await plain.handler(new Request(`http://localhost/api/v1${path}`));
    expect(expected.status).toBe(200);
    expect(await send("GET", path)).toEqual({ status: 200, body: await expected.json() });
  });

  it.each([
    ["GET", "/bills?staus=open", /staus/],
    ["GET", "/bills?limit=abc", /limit/],
    ["GET", "/bills?status=lost", /status/],
  ])("refuses %s %s and names the input", async (method, path, message) => {
    expect(await send(method, path)).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_input", message: expect.stringMatching(message) } },
    });
  });

  it("takes a body, or none when every field of it is optional", async () => {
    expect(await send("POST", "/bills/b1/pay", payer(), JSON.stringify({ note: "thanks" }))).toEqual({
      status: 200,
      body: { billId: "b1", note: "thanks" },
    });
    expect(await send("POST", "/bills/b1/pay", payer())).toEqual({ status: 200, body: { billId: "b1", note: null } });
  });

  it.each([
    ["a misspelt field", '{"nte":"x"}', /nte/],
    ["the path's field again", '{"billId":"other"}', /billId in the path only/],
    ["broken JSON", "{not json", /JSON object/],
    ["a list", "[]", /JSON object/],
    ["a wrong type", '{"note":5}', /note/],
  ])("refuses a body with %s", async (_what, body, message) => {
    expect(await send("POST", "/bills/b1/pay", payer(), body)).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_input", message: expect.stringMatching(message) } },
    });
  });

  it("answers with a declared error's own status and fields", async () => {
    expect(await send("POST", "/bills/locked/pay", payer())).toEqual({
      status: 423,
      body: { error: { code: "Locked", message: "Locked", details: { until: "Monday" } } },
    });
  });

  it("asks for a sign-in, a permission and an idempotency key", async () => {
    expect(await send("POST", "/bills/b1/pay", { "idempotency-key": "k" }, "{broken")).toMatchObject({ status: 401 });
    expect(await send("POST", "/bills/b1/pay", { "x-defect-actor": "payer" })).toMatchObject({
      status: 400,
      body: { error: { code: "idempotency_required" } },
    });
    await pool.query("DELETE FROM defect.permission_grants");
    expect(await send("POST", "/bills/b1/pay", payer())).toMatchObject({ status: 403 });
  });

  it("answers 204 when there is nothing to say, and 404 off the map", async () => {
    expect(await send("DELETE", "/bills/b1", { "idempotency-key": "k" })).toEqual({ status: 204, body: null });
    expect(await send("PATCH", "/bills/b1")).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
  });
});
