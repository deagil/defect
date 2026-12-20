// Makes an app the way a person would, then runs its full gate:
//   tsx scripts/smoke.ts --backend classic --web none --runtime node
// Needs DATABASE_URL, and a built CLI (pnpm --filter dstack build).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const options = process.argv.slice(2);
const tool = options[options.indexOf("--runtime") + 1] === "bun" ? "bun" : "pnpm";
const folder = mkdtempSync(join(tmpdir(), "dstack-smoke-"));
const app = join(folder, "smoke-app");

function run(command: string, args: string[], cwd: string): void {
  console.log(`> ${command} ${args.join(" ")}`);
  if (spawnSync(command, args, { cwd, stdio: "inherit" }).status !== 0) {
    console.error(`failed. The app is in ${app}`);
    process.exit(1);
  }
}

run(
  "node",
  [join(import.meta.dirname, "../cli/dist/index.js"), "new", "--name", "smoke-app", "--dir", app, ...options],
  folder,
);
// A fresh app has no lockfile yet.
run(tool, tool === "bun" ? ["install"] : ["install", "--no-frozen-lockfile"], app);
run("git", ["add", "--all"], app);
run(tool, ["run", "quality:full"], app);
rmSync(folder, { recursive: true, force: true });
