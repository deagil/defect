import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { callPort, DeadlineExceeded, defineIntegration, method, PortFailure } from "../../src/core/ports.js";

describe("callPort", () => {
  it("enforces the deadline when the adapter ignores the signal", async () => {
    const neverSettles = Promise.withResolvers<string>().promise;
    const call = callPort({ name: "slow", deadline: "20 millis", idempotencyKey: "k", run: () => neverSettles });
    expect(await Effect.runPromise(Effect.flip(call))).toBeInstanceOf(DeadlineExceeded);
  });

  it("gives a typed failure when the adapter throws", async () => {
    const call = callPort({ name: "x", deadline: "1 second", idempotencyKey: "k", run: async () => JSON.parse("{") });
    expect(await Effect.runPromise(Effect.flip(call))).toBeInstanceOf(PortFailure);
  });

  it("requires an idempotency key", async () => {
    const call = callPort({ name: "x", deadline: "1 second", idempotencyKey: "", run: async () => "ok" });
    expect(Exit.isFailure(await Effect.runPromiseExit(call))).toBe(true);
  });
});

describe("defineIntegration", () => {
  const calls: { input: { id: string }; key: string }[] = [];
  const demo = defineIntegration("demo", {
    send: method({
      deadline: "1 second",
      key: (input: { id: string }) => `order:${input.id}:send`,
      run: async (input, { idempotencyKey }) => {
        calls.push({ input, key: idempotencyKey });
        return { sent: input.id };
      },
    }),
    hang: method({
      deadline: "20 millis",
      key: (input: { id: string }) => input.id,
      run: () => Promise.withResolvers<string>().promise,
    }),
  });

  it("derives the key from the input and passes it to the vendor call", async () => {
    expect(await Effect.runPromise(demo.send({ id: "7" }))).toEqual({ sent: "7" });
    expect(calls).toEqual([{ input: { id: "7" }, key: "order:7:send" }]);
  });

  it("enforces the deadline", async () => {
    expect(await Effect.runPromise(Effect.flip(demo.hang({ id: "1" })))).toBeInstanceOf(DeadlineExceeded);
  });

  it("refuses a method without a deadline or key at compile time", () => {
    // @ts-expect-error a method needs a deadline
    const noDeadline = method({ key: (input: { id: string }) => input.id, run: async () => 1 });
    // @ts-expect-error a method needs a key
    const noKey = method({ deadline: "10 millis", run: async (input: { id: string }) => input.id });
    // @ts-expect-error the input type comes from key
    void demo.send({ id: 7 });
    expect([noDeadline, noKey]).toHaveLength(2);
  });
});
