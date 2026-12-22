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
import type { LocalPostgres } from "../src/database.js";
import { COMMAND, INSIDE_DSTACK, repoRoot, usualPlace } from "../src/place.js";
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
async function answer(
  given: Given,
  steps: [question: RegExp, ...keys: string[]][],
  found: LocalPostgres = { kind: "none" },
) {
  const input = new PassThrough();
  const screen = openScreen();
  const result = ask(given, { input, output: screen.output }, () => Promise.resolve(found));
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

void describe("dstack new, step by step", () => {
  const start = process.cwd();
  const folder = mkdtempSync(join(tmpdir(), "dstack-ask-"));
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
      [/web app/, ENTER],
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
        features: ["mcp", "docs"],
      },
      install: true,
      database: { found: "none", create: false },
    });
  });

  void it("moves with the arrows and switches features with space", async () => {
    const { result } = await answer({}, [
      [/called/, "shop", ENTER],
      [/web app/, DOWN, ENTER],
      [/runs it/, DOWN, ENTER],
      [/for\?/, DOWN, ENTER],
      // Off with MCP, past the docs and passkeys, on with workflows.
      [/should it have/, SPACE, DOWN, DOWN, DOWN, SPACE, ENTER],
      [/Install.*pnpm/, "n"],
    ]);
    assert.ok(result);
    assert.equal(result.install, false);
    assert.deepEqual(result.options.features.toSorted(), ["docs", "workflows"]);
    assert.equal(
      asCommand(result.options),
      `${COMMAND} new --name shop --web next --runtime node --with workflows --without mcp --multi-tenant`,
    );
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
      [/web app/, STOP],
    ]);
    assert.equal(later.result, null);
  });

  void it("puts an app in this folder, and never inside dstack's own repository", async () => {
    assert.equal(usualPlace("shop"), "shop");
    process.chdir(join(repoRoot, "cli"));
    try {
      assert.equal(usualPlace("shop"), join("../..", "shop"));
      const options = { name: "shop", dir: "shop", web: "none", runtime: "bun" } as const;
      assert.throws(() => scaffold({ ...options, features: [] }), { message: INSIDE_DSTACK });
      await assert.rejects(ask({ name: "shop", dir: "shop" }), { message: INSIDE_DSTACK });
    } finally {
      process.chdir(folder);
    }
  });

  const given: Given = { name: "shop", web: "none", runtime: "node", multiTenant: false, features: [] };
  const url = "postgres://me@127.0.0.1:5432/shop";

  void it("offers to make the database in a Postgres it found", async () => {
    const found = { kind: "ready", url, taken: false } as const;
    const yes = await answer(
      given,
      [
        [/Make a database called shop/, ENTER],
        [/Install/, ENTER],
      ],
      found,
    );
    assert.equal(yes.result?.options.databaseUrl, url);
    assert.deepEqual(yes.result.database, { found: "ready", create: true });
    const no = await answer(
      given,
      [
        [/Make a database/, "n"],
        [/Install/, ENTER],
      ],
      found,
    );
    assert.equal(no.result?.options.databaseUrl, undefined);
    assert.equal(no.result?.database.create, false);
  });

  void it("uses a database that is there already only when told to", async () => {
    const found = { kind: "ready", url, taken: true } as const;
    const usual = await answer(
      given,
      [
        [/already has a database called shop/, ENTER],
        [/Install/, ENTER],
      ],
      found,
    );
    assert.equal(usual.result?.options.databaseUrl, undefined);
    const told = await answer(
      given,
      [
        [/already has/, "y"],
        [/Install/, ENTER],
      ],
      found,
    );
    assert.equal(told.result?.options.databaseUrl, url);
    assert.equal(told.result.database.create, false);
  });

  void it("puts the same address in .env.example and compose.yaml, and the one found in .env", () => {
    const options = { name: "shop", web: "none", runtime: "node", features: [] } as const;
    scaffold({ ...options, dir: "usual", features: [] });
    assert.match(read("usual", ".env"), /^DATABASE_URL=postgres:\/\/dstack:dstack@127\.0\.0\.1:5432\/shop$/m);
    assert.match(read("usual", "compose.yaml"), /POSTGRES_DB: shop/);
    scaffold({ ...options, dir: "found", features: [], databaseUrl: url });
    assert.ok(read("found", ".env").startsWith(`DATABASE_URL=${url}\n`));
    assert.equal(read("found", ".env.example"), read("usual", ".env.example"));
  });

  void it("says when Bun is missing or too old", () => {
    assert.match(bunVersionProblem("1.3.12") ?? "", /needs Bun 1\.5 or newer, and you have 1\.3\.12/);
    assert.match(bunVersionProblem(undefined) ?? "", /not installed/);
    for (const version of ["1.5.0", "1.10.2", "2.0.0"]) assert.equal(bunVersionProblem(version), undefined);
  });

  void it("ends with what to run", async () => {
    const screen = openScreen();
    const options = { name: "a", dir: "a", web: "none", runtime: "node", features: ["mcp", "docs"] } as const;
    finish({ ...options, features: ["mcp", "docs"] }, { installed: false, found: "none" }, screen);
    await setImmediate();
    assert.match(screen.text, /pnpm install/);
    assert.match(screen.text, /docker compose up/);
    assert.match(screen.text, /localhost:3000\/docs/);
    assert.match(screen.text, /deagil\/stack new --name a --web none --runtime node/);
  });
});
