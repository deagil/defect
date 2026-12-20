// Runs on install. Containers and archives have no .git folder, and need no hooks.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

if (existsSync(".git")) {
  const [command, ...args] = "bun" in process.versions ? ["bunx", "lefthook"] : ["pnpm", "exec", "lefthook"];
  process.exit(spawnSync(command ?? "", [...args, "install"], { stdio: "inherit" }).status ?? 1);
}
