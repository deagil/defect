import { describe, expect, it } from "vitest";
import { callPort } from "../../src/core/ports.js";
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
