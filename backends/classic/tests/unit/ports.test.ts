import { describe, expect, it } from "vitest";
import { callPort, DeadlineExceeded, defineIntegration, method } from "../../src/core/ports.js";
import { err, ok } from "../../src/core/result.js";

describe("result unions", () => {
  it("wraps success and failure", () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err("not_found", "missing")).toEqual({
      ok: false,
      error: { code: "not_found", message: "missing" },
    });
  });
});

describe("port helper", () => {
  it("requires a deadline and idempotency key", async () => {
    await expect(
      callPort({
        name: "demo",
        deadlineMs: 0,
        idempotencyKey: "k",
        run: async () => "ok",
      }),
    ).rejects.toThrow(/deadline/);
  });

  it("enforces the deadline when the adapter ignores the signal", async () => {
    const neverSettles = Promise.withResolvers<string>().promise;
    const call = callPort({ name: "slow", deadlineMs: 20, idempotencyKey: "k", run: () => neverSettles });
    await expect(call).rejects.toThrow(/deadline/);
  });

  it("returns the adapter result", async () => {
    const value = await callPort({
      name: "demo",
      deadlineMs: 500,
      idempotencyKey: "k1",
      run: async () => "done",
    });
    expect(value).toBe("done");
  });
});

describe("defineIntegration", () => {
  const calls: { input: { id: string }; key: string }[] = [];
  const demo = defineIntegration("demo", {
    send: method({
      deadline: 1000,
      key: (input: { id: string }) => `order:${input.id}:send`,
      run: async (input, { idempotencyKey }) => {
        calls.push({ input, key: idempotencyKey });
        return { sent: input.id };
      },
    }),
    hang: method({
      deadline: 20,
      key: (input: { id: string }) => input.id,
      run: () => Promise.withResolvers<string>().promise,
    }),
  });

  it("derives the key from the input and passes it to the vendor call", async () => {
    expect(await demo.send({ id: "7" })).toEqual({ sent: "7" });
    expect(calls).toEqual([{ input: { id: "7" }, key: "order:7:send" }]);
  });

  it("enforces the deadline", async () => {
    await expect(demo.hang({ id: "1" })).rejects.toBeInstanceOf(DeadlineExceeded);
  });

  it("refuses a method without a deadline or key at compile time", () => {
    // @ts-expect-error a method needs a deadline
    const noDeadline = method({ key: (input: { id: string }) => input.id, run: async () => 1 });
    // @ts-expect-error a method needs a key
    const noKey = method({ deadline: 10, run: async (input: { id: string }) => input.id });
    // @ts-expect-error the input type comes from key
    void demo.send({ id: 7 });
    expect([noDeadline, noKey]).toHaveLength(2);
  });
});
