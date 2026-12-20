import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { callPort, DeadlineExceeded, PortFailure } from "../../src/core/ports.js";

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
