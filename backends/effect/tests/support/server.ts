import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { actions } from "../../src/actions/index.js";
import { inUrl, parseRoute } from "../../src/core/route.js";
// dstack:feature email
import { emailSettings } from "./email-provider.js";
// dstack:end email

const SignUp = z.object({ token: z.string(), user: z.object({ id: z.string() }) });

const packageRoot = join(import.meta.dirname, "../..");

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (!address || typeof address === "string") throw new Error("no port available");
  return address.port;
}

// Shared by every server a test boots, as in a real deploy, so they accept each other's sessions.
const authSecret = randomBytes(32).toString("base64url");

export type RunningServer = {
  url: string;
  output: () => string;
  /** Stops reading what the server prints, as a log collector does when it dies. */
  closeOutput: () => void;
  signal: (signal: NodeJS.Signals) => void;
  exited: Promise<number | NodeJS.Signals>;
};

/**
 * Boots the real entry point in its own process, the way a deploy does. The port is free when
 * picked but can be taken before the server binds it (by any outgoing connection), so a boot that
 * fails with EADDRINUSE is tried again on a new port.
 */
export async function bootServer(env: Record<string, string>): Promise<RunningServer> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await bootOnce(env, await freePort());
    } catch (error) {
      if (attempt >= 3 || !String(error).includes("EADDRINUSE")) throw error;
    }
  }
}

async function bootOnce(env: Record<string, string>, port: number): Promise<RunningServer> {
  const url = `http://localhost:${port}`;
  const flags = "bun" in process.versions ? [] : ["--import", "tsx"];
  const child: ChildProcess = spawn(process.execPath, [...flags, "src/index.ts"], {
    cwd: packageRoot,
    // DSTACK_ENV is set so that a developer's .env cannot switch these tests to development mode.
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DSTACK_ENV: "test",
      BETTER_AUTH_URL: url,
      BETTER_AUTH_SECRET: authSecret,
      // dstack:feature email
      ...(await emailSettings()),
      // dstack:end email
      // dstack:feature storage
      // Nothing answers there. A test that sends files gives an address of its own.
      STORAGE_URL: "http://127.0.0.1:1/files",
      STORAGE_REGION: "auto",
      STORAGE_ACCESS_KEY_ID: "test",
      STORAGE_SECRET_ACCESS_KEY: "test",
      // dstack:end storage
      // So a test can say which address a call is from, as a proxy would.
      TRUSTED_PROXIES: "127.0.0.1,::1",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  // A test that times out never reaches its own cleanup.
  const stop = () => void child.kill("SIGKILL");
  process.once("exit", stop);
  child.once("exit", () => process.off("exit", stop));

  let output = "";
  const ready = Promise.withResolvers<undefined>();
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("listening on")) ready.resolve(undefined);
    });
  }
  const exited = once(child, "exit").then(() => child.exitCode ?? child.signalCode ?? 1);
  await Promise.race([
    ready.promise,
    exited.then((code) => {
      throw new Error(`server exited with ${code} before it was ready:\n${output}`);
    }),
  ]);
  return {
    url,
    output: () => output,
    closeOutput: () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    },
    signal: (signal) => void child.kill(signal),
    exited,
  };
}

export async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const answer: unknown = await response.json();
  return { status: response.status, body: answer };
}

/** Runs an action through its route, with each input where the route wants it. */
export async function callAction(url: string, name: string, input: object, headers: Record<string, string> = {}) {
  const action = actions[name];
  if (!action) throw new Error(`no action ${name}`);
  const { method, path } = parseRoute(action.http);
  const rest = new Map<string, unknown>(Object.entries(input));
  const filled = path.replaceAll(/:([^/]+)/g, (_match, key: string) => {
    const value = String(rest.get(key));
    rest.delete(key);
    return encodeURIComponent(value);
  });
  const query = new URLSearchParams([...rest].map(([key, value]): [string, string] => [key, String(value)]));
  const sent = inUrl(method)
    ? fetch(`${url}/api/v1${filled}?${query.toString()}`, { method, headers })
    : fetch(`${url}/api/v1${filled}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(Object.fromEntries(rest)),
      });
  const response = await sent;
  const body: unknown = response.status === 204 ? null : await response.json();
  return { status: response.status, body };
}

/** Headers for a caller at an address nobody else has, so that tests do not use up each other's limits. */
export function fromNewAddress(): { "x-forwarded-for": string } {
  const groups = randomBytes(4).toString("hex").match(/.{4}/g) ?? [];
  return { "x-forwarded-for": `2001:db8:${groups.join(":")}::1` };
}

/** Signs up through the public API and returns a bearer token. */
export async function signUp(url: string): Promise<{ userId: string; email: string; authorization: string }> {
  const email = `${crypto.randomUUID()}@example.com`;
  const input = { email, password: "a-long-password", name: "Test" };
  const result = await post(`${url}/api/auth/sign-up/email`, input, { origin: url, ...fromNewAddress() });
  if (result.status !== 200) throw new Error(`sign-up failed: ${result.status} ${JSON.stringify(result.body)}`);
  const { token, user } = SignUp.parse(result.body);
  return { userId: user.id, email, authorization: `Bearer ${token}` };
}
