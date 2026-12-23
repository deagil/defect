// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { after, before, describe, it } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { asCommand, ask, finish, type Given } from "../src/ask.js";
import { bunVersionProblem } from "../src/bun-version.js";
import { COMMAND, INSIDE_DEFECT, repoRoot, usualPlace } from "../src/place.js";
import { scaffold } from "../src/scaffold.js";

const ENTER = "\r";
const DOWN = "\u001B[B";
const SPACE = " ";
const STOP = "\u0003";

/** A screen that says when something new is on it. */
function openScreen() {
  const output = new PassThrough();
  const screen = { output, text: "", changed: Promise.withResolvers<void>() };
  output.on("data", (part: Buffer) => {
    screen.text += stripVTControlCharacters(part.toString());
    screen.changed.resolve();
    screen.changed = Promise.withResolvers<void>();
  });
  return screen;
}

/** Answers each question once it is on the screen, with the keys a person would press. */
async function answer(given: Given, steps: [question: RegExp, ...keys: string[]][]) {
  const input = new PassThrough();
  const screen = openScreen();
  const result = ask(given, { input, output: screen.output });
  for (const [question, ...keys] of steps) {
    while (!question.test(screen.text)) await screen.changed.promise;
    screen.text = "";
    for (const key of keys) {
      input.write(key);
      // One key at a time, as from a keyboard. Together they would be read as pasted text.
      await setImmediate();
    }
  }
  return { result: await result, text: screen.text };
}

const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

void describe("defect new, step by step", () => {
  const start = process.cwd();
  const folder = mkdtempSync(join(tmpdir(), "defect-ask-"));
  before(() => {
    mkdirSync(join(folder, "taken"));
    process.chdir(folder);
  });
  after(() => {
    process.chdir(start);
    rmSync(folder, { recursive: true });
  });

  void it("gives the usual app to someone who only presses enter", async () => {
    const { result } = await answer({}, [
      [/called/, ENTER],
      [/making/, ENTER],
      [/framework/, ENTER],
      [/look\?/, ENTER],
      [/runs it/, ENTER],
      [/for\?/, ENTER],
      [/should it have/, ENTER],
      [/Install/, ENTER],
    ]);
    assert.deepEqual(result, {
      options: {
        name: "my-app",
        dir: "my-app",
        web: "tanstack",
        runtime: "bun",
        multiTenant: false,
        features: ["docs", "mcp"],
      },
      install: true,
    });
  });

  void it("moves with the arrows and switches features with space", async () => {
    const { result } = await answer({}, [
      [/called/, "shop", ENTER],
      [/making/, ENTER],
      [/framework/, DOWN, ENTER],
      [/look\?/, DOWN, ENTER],
      [/runs it/, DOWN, ENTER],
      [/for\?/, DOWN, ENTER],
      // Next.js has no shell. Past the docs and email, off with MCP, past traces, passkeys and storage, on with workflows.
      [/should it have/, DOWN, DOWN, SPACE, DOWN, DOWN, DOWN, DOWN, SPACE, ENTER],
      [/Install.*pnpm/, "n"],
    ]);
    assert.ok(result);
    assert.equal(result.install, false);
    assert.deepEqual(result.options.features.toSorted(), ["docs", "workflows"]);
    assert.equal(
      asCommand(result.options),
      `${COMMAND} new --name shop --web next --runtime node --with workflows --without mcp --multi-tenant --style factory`,
    );
  });

  void it("offers the shell with TanStack Start, and no other web app once it is asked for", async () => {
    const given = { name: "shop", runtime: "bun", multiTenant: false } as const;
    const { result } = await answer({ ...given, web: "tanstack" }, [
      [/look\?/, ENTER],
      // Past the assistant, docs, email, MCP, traces and passkeys.
      [/should it have/, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, SPACE, ENTER],
      [/Install/, ENTER],
    ]);
    assert.deepEqual(result?.options.features.toSorted(), ["docs", "mcp", "shell"]);
    assert.match(asCommand(result.options), /--web tanstack --runtime bun --with shell$/);
    const { result: only } = await answer({ ...given, features: ["shell"] }, [
      [/framework/, ENTER],
      [/look\?/, ENTER],
      [/Install/, ENTER],
    ]);
    assert.equal(only?.options.web, "tanstack");
  });

  void it("asks nothing about the server for an app that is only a web app", async () => {
    const { result } = await answer({}, [
      [/called/, "site", ENTER],
      [/making/, DOWN, ENTER],
      [/framework/, DOWN, ENTER],
      [/look\?/, ENTER],
      [/runs it/, ENTER],
      [/Install/, ENTER],
    ]);
    assert.ok(result);
    assert.deepEqual([result.options.webOnly, result.options.features], [true, []]);
    assert.equal(asCommand(result.options), `${COMMAND} new --name site --web next --runtime bun --web-only`);
    const screen = openScreen();
    finish(result.options, true, screen);
    await setImmediate();
    assert.doesNotMatch(screen.text, /Docker/);
    // The flag answers the first question, and no other.
    const flagged = await answer({ name: "site", webOnly: true, runtime: "bun" }, [
      [/framework/, ENTER],
      [/look\?/, ENTER],
      [/Install/, ENTER],
    ]);
    assert.equal(flagged.result?.options.webOnly, true);
  });

  void it("offers a server alone, which has no framework or look", async () => {
    const { result } = await answer({ name: "api", runtime: "bun" }, [
      [/making/, DOWN, DOWN, ENTER],
      [/for\?/, ENTER],
      [/should it have/, ENTER],
      [/Install/, ENTER],
    ]);
    assert.equal(result?.options.web, "none");
    assert.equal(result.options.webOnly, undefined);
  });

  void it("asks only for what the flags left out", async () => {
    const given = { name: "shop", dir: "apps/shop", web: "none", multiTenant: true, features: ["docs"] } as const;
    const { result } = await answer({ ...given, features: ["docs"] }, [
      [/runs it/, ENTER],
      [/Install/, ENTER],
    ]);
    assert.deepEqual(result?.options, { ...given, runtime: "bun" });
  });

  void it("does not accept a name that cannot be used", async () => {
    const { result } = await answer({ web: "none", runtime: "bun", multiTenant: false, features: [] }, [
      [/called/, "My App", ENTER],
      [/lowercase/, ...Array<string>(6).fill("\u007F"), "taken", ENTER],
      [/taken already exists/, "-2", ENTER],
      [/Install/, ENTER],
    ]);
    assert.equal(result?.options.name, "taken-2");
  });

  void it("says so before asking anything when the folder is taken", async () => {
    await assert.rejects(ask({ name: "taken" }), /taken already exists/);
  });

  void it("makes nothing when stopped, at the first question or a later one", async () => {
    const first = await answer({}, [[/called/, STOP]]);
    assert.equal(first.result, null);
    assert.match(first.text, /Nothing was made/);
    const later = await answer({}, [
      [/called/, ENTER],
      [/making/, STOP],
    ]);
    assert.equal(later.result, null);
  });

  void it("puts an app in this folder, and never inside Defect's own repository", async () => {
    assert.equal(usualPlace("shop"), "shop");
    process.chdir(join(repoRoot, "cli"));
    try {
      assert.equal(usualPlace("shop"), join("../..", "shop"));
      const options = { name: "shop", dir: "shop", web: "none", runtime: "bun" } as const;
      assert.throws(() => scaffold({ ...options, features: [] }), { message: INSIDE_DEFECT });
      await assert.rejects(ask({ name: "shop", dir: "shop" }), { message: INSIDE_DEFECT });
    } finally {
      process.chdir(folder);
    }
  });

  void it("gives each app a database of its own, at the same address everywhere", () => {
    const options = { web: "none", runtime: "node" } as const;
    const addresses = ["one", "two"].map((name) => {
      scaffold({ ...options, name, dir: name, features: [] });
      const address = /^DATABASE_URL=(.*)$/m.exec(read(name, ".env"))?.[1] ?? "";
      assert.ok(read(name, ".env.example").includes(address));
      const { port, pathname } = new URL(address);
      assert.equal(pathname, `/${name}`);
      assert.ok(read(name, "compose.yaml").includes(`127.0.0.1:${port}:5432`));
      assert.ok(read(name, "compose.yaml").includes(`POSTGRES_DB: ${name}`));
      return port;
    });
    assert.notEqual(addresses[0], addresses[1]);
  });

  void it("says when Bun is missing or too old", () => {
    assert.match(bunVersionProblem("1.3.12") ?? "", /needs Bun 1\.5 or newer, and you have 1\.3\.12/);
    assert.match(bunVersionProblem(undefined) ?? "", /not installed/);
    for (const version of ["1.5.0", "1.10.2", "2.0.0"]) assert.equal(bunVersionProblem(version), undefined);
  });

  void it("installs without asking for an app with a style, which needs a web app", async () => {
    const given = { name: "shop", runtime: "bun", multiTenant: false, features: [], preset: "nova" } as const;
    const { result, text } = await answer({ ...given, features: [] }, [[/framework/, DOWN, ENTER]]);
    assert.doesNotMatch(text, /Just a server/);
    assert.equal(result?.install, true);
    assert.equal(
      asCommand(result.options),
      `${COMMAND} new --name shop --web next --runtime bun --without docs,mcp --preset nova`,
    );
  });

  void it("ends with what to run", async () => {
    const screen = openScreen();
    const options = { name: "a", dir: "a", web: "none", runtime: "node", features: ["mcp", "docs"] } as const;
    finish({ ...options, features: ["mcp", "docs"] }, false, screen);
    await setImmediate();
    assert.match(screen.text, /pnpm install/);
    assert.match(screen.text, /Open Docker/);
    assert.match(screen.text, /localhost:3000\/docs/);
    assert.match(screen.text, /deagil\/defect new --name a --web none --runtime node/);
  });
});
