import { describe, expect, it } from "vitest";
import { callPort } from "../src/core/ports.js";
import { ok } from "../src/core/result.js";

describe("effect starter", () => {
  it("returns a result union", () => {
    expect(ok("ok")).toEqual({ ok: true, value: "ok" });
  });

  it("runs a port with a deadline and idempotency key", async () => {
    const value = await callPort({
      name: "demo",
      deadlineMs: 250,
      idempotencyKey: "k",
      run: async () => 7,
    });
    expect(value).toBe(7);
  });
});
