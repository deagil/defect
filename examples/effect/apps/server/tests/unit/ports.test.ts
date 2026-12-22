import { Config, ConfigProvider, Data, Effect, Exit, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import {
  attempt,
  callPort,
  DeadlineExceeded,
  defineIntegration,
  type Integration,
  method,
  PortFailure,
} from "../../src/core/ports.js";

describe("callPort", () => {
  it("enforces the deadline when the adapter ignores the signal", async () => {
    const neverSettles = Promise.withResolvers<string>().promise;
    const call = callPort({
      name: "slow",
      deadline: "20 millis",
      idempotencyKey: "k",
      run: attempt(() => neverSettles),
    });
    expect(await Effect.runPromise(Effect.flip(call))).toBeInstanceOf(DeadlineExceeded);
  });

  it("gives a typed failure when the adapter throws", async () => {
    const call = callPort({
      name: "x",
      deadline: "1 second",
      idempotencyKey: "k",
      run: attempt(async () => JSON.parse("{")),
    });
    expect(await Effect.runPromise(Effect.flip(call))).toBeInstanceOf(PortFailure);
  });

  it("requires an idempotency key", async () => {
    const call = callPort({ name: "x", deadline: "1 second", idempotencyKey: "", run: Effect.succeed("ok") });
    expect(Exit.isFailure(await Effect.runPromiseExit(call))).toBe(true);
  });
});

class Declined extends Data.TaggedError("Declined")<{ reason: string }> {}

describe("defineIntegration", () => {
  const calls: { input: { id: string }; key: string }[] = [];
  const demo = defineIntegration("demo", {
    send: method({
      deadline: "1 second",
      key: (input: { id: string }) => `order:${input.id}:send`,
      run: (input, { idempotencyKey }) =>
        attempt(async () => {
          calls.push({ input, key: idempotencyKey });
          return { sent: input.id };
        }),
    }),
    pay: method({
      deadline: "1 second",
      key: (input: { id: string }) => input.id,
      run: () => Effect.fail(new Declined({ reason: "no funds" })),
    }),
    hang: method({
      deadline: "20 millis",
      key: (input: { id: string }) => input.id,
      run: () => attempt(() => Promise.withResolvers<string>().promise),
    }),
  });

  const live = demo.layer.pipe(Layer.provide(FetchHttpClient.layer));
  const run = <A>(call: Effect.Effect<A, unknown, Layer.Success<typeof live>>) =>
    Effect.runPromise(call.pipe(Effect.provide(live)));

  it("derives the key from the input and passes it to the vendor call", async () => {
    expect(await run(demo.send({ id: "7" }))).toEqual({ sent: "7" });
    expect(calls).toEqual([{ input: { id: "7" }, key: "order:7:send" }]);
  });

  it("enforces the deadline", async () => {
    expect(await run(Effect.flip(demo.hang({ id: "1" })))).toBeInstanceOf(DeadlineExceeded);
  });

  it("passes on a failure the vendor call declares, and makes callers deal with it", async () => {
    expect(await run(Effect.flip(demo.pay({ id: "1" })))).toMatchObject({ reason: "no funds" });
    // @ts-expect-error a PortFailure, a DeadlineExceeded and a Declined can still come out
    // @effect-diagnostics-next-line missingEffectError:off
    const unhandled: Effect.Effect<unknown, never, Integration<"demo">> = demo.pay({ id: "1" });
    expect(Effect.isEffect(unhandled)).toBe(true);
  });

  it("does not run where neither the integration nor a fake is provided", () => {
    // @ts-expect-error Integration<"demo"> is missing
    // @effect-diagnostics-next-line missingEffectContext:off
    const unprovided: Effect.Effect<unknown, unknown> = demo.send({ id: "1" });
    expect(Effect.isEffect(unprovided)).toBe(true);
  });

  it("refuses a method without a deadline or key at compile time", () => {
    // @ts-expect-error a method needs a deadline
    const noDeadline = method({ key: (input: { id: string }) => input.id, run: () => Effect.succeed(1) });
    // @ts-expect-error a method needs a key
    const noKey = method({ deadline: "10 millis", run: (input: { id: string }) => Effect.succeed(input.id) });
    // @ts-expect-error the input type comes from key
    void demo.send({ id: 7 });
    expect([noDeadline, noKey]).toHaveLength(2);
  });
});

describe("an integration's fake", () => {
  const seen: string[] = [];
  const shop = defineIntegration("shop", Config.all({ url: Config.URL("SHOP_URL") }), {
    order: method({
      deadline: "20 millis",
      key: (input: { id: string }) => `order:${input.id}`,
      run: (_input, { settings }) => Effect.succeed({ from: settings.url.host }),
    }),
    cancel: method({
      deadline: "1 second",
      key: (input: { id: string }) => `cancel:${input.id}`,
      run: () => Effect.succeed("cancelled"),
    }),
  });

  it("replaces the vendor call and gets its key, and needs no settings or HTTP client", async () => {
    const fake = shop.fake({
      order: ({ id }, { idempotencyKey }) => {
        seen.push(idempotencyKey);
        return Effect.succeed({ from: `fake ${id}` });
      },
    });
    expect(await Effect.runPromise(shop.order({ id: "1" }).pipe(Effect.provide(fake)))).toEqual({ from: "fake 1" });
    expect(seen).toEqual(["order:1"]);
  });

  it("keeps the method's deadline", async () => {
    const fake = shop.fake({ order: () => Effect.never });
    const late = Effect.flip(shop.order({ id: "1" })).pipe(Effect.provide(fake));
    expect(await Effect.runPromise(late)).toBeInstanceOf(DeadlineExceeded);
  });

  it("says which method a test forgot to fake", async () => {
    const call = shop.cancel({ id: "1" }).pipe(Effect.provide(shop.fake({})));
    await expect(Effect.runPromise(call)).rejects.toThrow(/shop\.cancel was called/);
  });

  const start = (env: Record<string, string>) =>
    Effect.runPromise(
      shop
        .order({ id: "1" })
        .pipe(
          Effect.provide(shop.layer.pipe(Layer.provide(FetchHttpClient.layer))),
          Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env)),
        ),
    );

  it("is not needed for the real one, which hands its settings to each call", async () => {
    expect(await start({ SHOP_URL: "https://shop.example" })).toEqual({ from: "shop.example" });
  });

  const wrong: Record<string, string>[] = [{}, { SHOP_URL: "" }, { SHOP_URL: "not a url" }];
  it.each(wrong)("stops the start with settings %j", async (env) => {
    await expect(start(env)).rejects.toThrow(/Wrong settings for shop:[^]*SHOP_URL/);
  });
});

describe("a vendor's reply", () => {
  const Order = Schema.Struct({ id: Schema.String });
  const orders = defineIntegration("orders", {
    get: method({
      deadline: "1 second",
      key: (id: string) => `get:${id}`,
      run: (id) =>
        HttpClient.get(`https://orders.example/${id}`).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(Order)),
        ),
    }),
  });
  let headers: Readonly<Record<string, string | undefined>> = {};
  const get = (reply: () => Response) => {
    const client = HttpClient.make((request) => {
      headers = request.headers;
      return Effect.sync(() => HttpClientResponse.fromWeb(request, reply()));
    });
    const layer = orders.layer.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)));
    return orders.get("1").pipe(Effect.provide(layer));
  };

  it("is returned when it fits the schema", async () => {
    expect(await Effect.runPromise(get(() => Response.json({ id: "1", more: true })))).toEqual({ id: "1" });
  });

  it.each([
    ["has a bad status", () => Response.json({ id: "1" }, { status: 503 }), /orders\.get failed: .*503/],
    ["does not fit the schema", () => Response.json({ id: 1 }), /orders\.get failed: .*string/i],
    ["is not JSON", () => new Response("<html>"), /orders\.get failed: .*orders\.example/],
  ])("is a fault when it %s", async (_case, reply, message) => {
    const error = await Effect.runPromise(Effect.flip(get(reply)));
    expect(error).toBeInstanceOf(PortFailure);
    expect(error.message).toMatch(message);
  });

  it("carries no trace headers while tracing is off", async () => {
    await Effect.runPromise(get(() => Response.json({ id: "1" })));
    expect([headers.traceparent, headers.b3]).toEqual([undefined, undefined]);
  });
});
