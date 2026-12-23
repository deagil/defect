// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { checkArgs } from "../src/args.js";
import { repoRoot } from "../src/place.js";

const helps = [["--help"], ["new", "--help"], ["new", "--name", "shop", "-h"], ["add", "--help"]];

/** Runs the command itself, in an empty folder of its own. */
function defect(args: string[]) {
  const folder = mkdtempSync(join(tmpdir(), "defect-args-"));
  const command = ["--import", import.meta.resolve("tsx"), join(repoRoot, "cli/src/index.ts"), ...args];
  const { status, stdout, stderr } = spawnSync(process.execPath, command, { cwd: folder, encoding: "utf8" });
  const made = readdirSync(folder);
  rmSync(folder, { recursive: true });
  return { status, stdout, stderr, made };
}

void describe("the arguments of defect", () => {
  let helped: ReturnType<typeof defect>[] = [];
  let mistyped: ReturnType<typeof defect> | undefined;
  before(() => {
    helped = helps.map(defect);
    mistyped = defect(["new", "--wbe", "next"]);
  });

  void it("shows the help and makes nothing, wherever --help is", () => {
    assert.equal(helped.length, helps.length);
    for (const { status, stdout, made } of helped) {
      assert.equal(status, 0);
      assert.match(stdout, /^Usage:/);
      assert.deepEqual(made, []);
    }
  });

  void it("makes nothing when it does not know a flag", () => {
    assert.equal(mistyped?.status, 1);
    assert.match(mistyped.stderr, /defect new has no --wbe/);
    assert.deepEqual(mistyped.made, []);
  });

  void it("refuses what a command would otherwise ignore", () => {
    assert.throws(() => checkArgs(["new", "shop"]), /use --name shop/);
    assert.throws(() => checkArgs(["new", "--name"]), /--name needs a value/);
    assert.throws(() => checkArgs(["new", "--name", "--yes"]), /--name needs a value/);
    assert.throws(() => checkArgs(["new", "--yes=no"]), /--yes takes no value/);
    assert.throws(() => checkArgs(["add", "email", "storage"]), /does not take "storage"/);
    assert.throws(() => checkArgs(["nwe"]), /no command "nwe"/);
  });

  void it("takes a value after a space or an equals sign", () => {
    const expected = ["new", "--name", "shop", "--web", "next", "--multi-tenant"];
    assert.deepEqual(checkArgs(expected), expected);
    assert.deepEqual(checkArgs(["new", "--name=shop", "--web=next", "--multi-tenant"]), expected);
    const look = ["new", "--style", "shadcn", "--preset", "nova"];
    assert.deepEqual(checkArgs(look), look);
    assert.deepEqual(checkArgs(["add", "--web", "next", "web"]), ["add", "web", "--web", "next"]);
  });
});
