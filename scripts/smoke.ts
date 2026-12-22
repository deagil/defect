// Makes an app the way a person would, then runs its full gate:
//   tsx scripts/smoke.ts --backend classic --web none --runtime node [--without docs] [--round-trip mcp]
// With --round-trip, it then removes each feature named, runs the full gate again, adds them back,
// and checks every file but the lockfile is exactly as it was.
// Needs DATABASE_URL, and a built CLI (pnpm --filter dstack build).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const tool = flag("--runtime") === "bun" ? "bun" : "pnpm";
const roundTrip = (flag("--round-trip") ?? "").split(",").filter(Boolean);
const newArgs = args.filter((arg, index) => arg !== "--round-trip" && args[index - 1] !== "--round-trip");
const folder = mkdtempSync(join(tmpdir(), "dstack-smoke-"));
const app = join(folder, "smoke-app");
const cli = join(import.meta.dirname, "../cli/dist/index.js");

function run(command: string, commandArgs: string[], cwd: string): string {
  console.log(`> ${command} ${commandArgs.join(" ")}`);
  const result = spawnSync(command, commandArgs, { cwd, stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" });
  process.stdout.write(result.stdout);
  if (result.status !== 0) {
    console.error(`failed. The app is in ${app}`);
    process.exit(1);
  }
  return result.stdout;
}

const install = () => run(tool, tool === "bun" ? ["install"] : ["install", "--no-frozen-lockfile"], app);
const gate = () => run(tool, ["run", "quality:full"], app);

run("node", [cli, "new", "--name", "smoke-app", "--dir", app, ...newArgs], folder);
// A fresh app has no lockfile yet.
install();
run("git", ["add", "--all"], app);
gate();

if (roundTrip.length > 0) {
  run("git", ["-c", "user.name=smoke", "-c", "user.email=smoke@example.com", "commit", "--quiet", "-m", "app"], app);
  for (const feature of roundTrip) run("node", [cli, "remove", feature], app);
  install();
  gate();
  for (const feature of roundTrip) run("node", [cli, "add", feature], app);
  install();
  // The package manager may resolve transitive versions differently when packages come back, so
  // lockfiles are left out. Every package.json, which dstack writes, must be exactly as it was.
  const changed = run("git", ["status", "--porcelain", "--", ".", ":!pnpm-lock.yaml", ":!bun.lock"], app).trim();
  if (changed) {
    console.error(`Adding the features back did not restore the app:\n${changed}`);
    process.exit(1);
  }
  gate();
}
rmSync(folder, { recursive: true, force: true });
