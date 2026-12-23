import { describe, expect, it } from "vitest";
import { readEnv } from "../../src/env.js";

const DATABASE_URL = "postgres://localhost/app";
const BETTER_AUTH_SECRET = "x".repeat(32);

describe("readEnv", () => {
  it("refuses to start without an auth secret", () => {
    expect(() => readEnv({ DATABASE_URL })).toThrow(/BETTER_AUTH_SECRET is required/);
  });

  it("uses a different temporary secret each time in development", () => {
    const env = { DATABASE_URL, DEFECT_ENV: "development" };
    expect(readEnv(env).authSecret).not.toBe(readEnv(env).authSecret);
  });

  it("refuses header-based test auth outside development", () => {
    expect(() => readEnv({ DATABASE_URL, BETTER_AUTH_SECRET, DEFECT_TEST_AUTH: "1" })).toThrow(/DEFECT_ENV/);
  });

  it.each([
    [{ PORT: "abc" }, /PORT/],
    [{ PORT: "70000" }, /PORT/],
    [{ DATABASE_URL: "" }, /DATABASE_URL/],
    [{ TRUSTED_PROXIES: "10.0.0.0/8, my-proxy" }, /TRUSTED_PROXIES: "my-proxy"/],
  ])("names a wrong or missing setting: %j", (wrong, name) => {
    expect(() => readEnv({ DATABASE_URL, BETTER_AUTH_SECRET, ...wrong })).toThrow(name);
  });

  it("reads the proxies to trust, as addresses or networks", () => {
    const { trustedProxies } = readEnv({
      DATABASE_URL,
      BETTER_AUTH_SECRET,
      TRUSTED_PROXIES: "10.0.0.0/8, 192.0.2.7,::1",
    });
    expect(trustedProxies.map(String)).toHaveLength(3);
    expect(readEnv({ DATABASE_URL, BETTER_AUTH_SECRET }).trustedProxies).toEqual([]);
  });

  it("fills in what may be left out", () => {
    expect(readEnv({ DATABASE_URL, BETTER_AUTH_SECRET, PORT: "", HOST: "" })).toMatchObject({
      host: "0.0.0.0",
      port: 3000,
      authUrl: "http://localhost:3000",
    });
  });
});
