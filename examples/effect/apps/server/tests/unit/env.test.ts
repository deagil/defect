import { describe, expect, it } from "vitest";
import { readEnv } from "../../src/env.js";

const DATABASE_URL = "postgres://localhost/app";
const BETTER_AUTH_SECRET = "x".repeat(32);

describe("readEnv", () => {
  it("refuses to start without an auth secret", () => {
    expect(() => readEnv({ DATABASE_URL })).toThrow(/BETTER_AUTH_SECRET is required/);
  });

  it("uses a different temporary secret each time in development", () => {
    const env = { DATABASE_URL, DSTACK_ENV: "development" };
    expect(readEnv(env).authSecret).not.toBe(readEnv(env).authSecret);
  });

  it("refuses header-based test auth outside development", () => {
    expect(() => readEnv({ DATABASE_URL, BETTER_AUTH_SECRET, DSTACK_TEST_AUTH: "1" })).toThrow(/DSTACK_ENV/);
  });
});
