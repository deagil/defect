// Runs the quality gate: `quality.ts fast` before every push, `quality.ts full` on pull requests.
// Hooks, CI and people all use this file, so a check added here runs everywhere.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Check = { name: string; command: string[]; cwd?: string };

const root = process.cwd();
const api = join(root, "apps/server");
const isBun = "bun" in process.versions;
/** Made with --web-only. From defect.json, so that a server that has gone missing still fails. */
const { webOnly = false }: { webOnly?: boolean } = JSON.parse(readFileSync(join(root, "defect.json"), "utf8"));
const usesEffect = !webOnly && readFileSync(join(api, "package.json"), "utf8").includes('"effect"');
const hasWeb = existsSync(join(root, "apps/web"));

const script = (name: string): string[] => [
  process.execPath,
  ...(isBun ? [] : ["--import", "tsx"]),
  `checks/scripts/${name}.ts`,
];
const tool = (name: string, ...args: string[]): string[] =>
  isBun ? ["bunx", name, ...args] : ["pnpm", "exec", name, ...args];
// Fast native checkers, both ports of the TypeScript 7 checker. quality:full also runs tsc as a reference.
const typecheck = (): string[] => (isBun ? ["bun", "check"] : tool("tsrs", "--noEmit"));
const tests = (folder: string): string[] =>
  isBun ? ["bun", "test", `tests/${folder}`] : tool("vitest", "run", `tests/${folder}`);

const fast: Check[] = [
  { name: "format", command: isBun ? ["bun", "fmt", "--check", "."] : tool("oxfmt", "--check", ".") },
  { name: "structure", command: script("check-structure") },
  { name: "locked checks", command: script("check-lock") },
  ...(webOnly
    ? []
    : [
        { name: "determinism", command: script("check-determinism") },
        { name: "primitives", command: script("check-primitives") },
        { name: "migrations", command: script("check-migrations") },
        // defect:multi-tenant
        { name: "tenancy", command: script("check-tenancy") },
        // defect:end multi-tenant
        { name: "contracts", command: script("check-contracts") },
      ]),
  { name: "imports", command: tool("depcruise", "--config", "checks/dependency-cruiser.mjs", "apps") },
  { name: "unused code", command: tool("knip", "--config", "checks/knip.json") },
  { name: "lint", command: tool("oxlint", "--type-aware", "-c", "checks/oxlintrc.json", "apps") },
  ...(webOnly
    ? []
    : [
        { name: "types", command: typecheck(), cwd: api },
        { name: "unit tests", command: tests("unit"), cwd: api },
      ]),
  ...(usesEffect
    ? [
        {
          name: "effect",
          command: tool("effect-tsgo", "diagnostics", "--project", "tsconfig.json", "--strict"),
          cwd: api,
        },
      ]
    : []),
  ...(hasWeb ? [{ name: "web types", command: typecheck(), cwd: join(root, "apps/web") }] : []),
];

// One at a time: these boot servers and databases.
const slow: Check[] = [
  // tsc is the reference: if it disagrees with the fast checker above, this fails.
  ...(webOnly ? [] : [{ name: "types (tsc)", command: tool("tsc", "--noEmit"), cwd: api }]),
  ...(hasWeb ? [{ name: "web types (tsc)", command: tool("tsc", "--noEmit"), cwd: join(root, "apps/web") }] : []),
  ...(webOnly ? [] : [{ name: "integration tests", command: tests("integration"), cwd: api }]),
  ...(hasWeb
    ? [
        {
          name: "web build",
          command: isBun ? ["bun", "run", "build"] : ["pnpm", "build"],
          cwd: join(root, "apps/web"),
        },
      ]
    : []),
];

async function run(check: Check): Promise<boolean> {
  const started = performance.now();
  const [command = "", ...args] = check.command;
  const child = spawn(command, args, { cwd: check.cwd ?? root, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const code = await new Promise<number>((resolve) => {
    child.on("error", (error) => {
      output += error.message;
      resolve(1);
    });
    child.on("close", (status) => resolve(status ?? 1));
  });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`${code === 0 ? "pass" : "FAIL"}  ${check.name} (${seconds}s)`);
  if (code !== 0) console.log(output.trimEnd());
  return code === 0;
}

const mode = process.argv[2];
if (mode !== "fast" && mode !== "full") {
  console.error("usage: quality.ts fast|full");
  process.exit(2);
}

const results = await Promise.all(fast.map(run));
if (mode === "full") {
  for (const check of slow) results.push(await run(check));
}
// Not process.exit(), which can cut off output that is still being written to a pipe.
if (results.includes(false)) process.exitCode = 1;
