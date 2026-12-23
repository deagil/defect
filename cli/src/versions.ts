import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { NewOptions } from "./index.js";
import { repoRoot, REPOSITORY } from "./place.js";

/** Runs git, and gives back what it printed. */
export function git(args: string[], options: { cwd?: string; env?: Record<string, string>; input?: string } = {}) {
  const { status, stdout, stderr, error } = spawnSync("git", args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    input: options.input,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  if (error) throw new Error(`git did not start: ${error.message}`);
  return { ok: status === 0, out: stdout, problem: stderr.trim() };
}

/** The same, for a command that has to work. */
export function mustGit(args: string[], options: Parameters<typeof git>[1] = {}): string {
  const { ok, out, problem } = git(args, options);
  if (!ok) throw new Error(`git ${args.join(" ")} failed:\n${problem}`);
  return out.trim();
}

/**
 * The commit this copy of Defect is from, which is its version. npx keeps it in the lockfile next to what it
 * downloaded. Undefined if Defect was installed some other way.
 */
export function currentVersion(): string | undefined {
  if (existsSync(join(repoRoot, ".git"))) return mustGit(["rev-parse", "HEAD"], { cwd: repoRoot });
  const lock = join(dirname(repoRoot), ".package-lock.json");
  if (!existsSync(lock)) return undefined;
  const { packages = {} }: { packages?: Record<string, { resolved?: string }> } = JSON.parse(
    readFileSync(lock, "utf8"),
  );
  return /#([0-9a-f]{40})$/.exec(packages["node_modules/defect-repo"]?.resolved ?? "")?.[1];
}

export const short = (version: string): string => version.slice(0, 7);

/** Defect's history, as the folder git keeps it in: this copy's own, or one downloaded into `work`. */
export function history(work: string): string {
  if (existsSync(join(repoRoot, ".git"))) return mustGit(["rev-parse", "--absolute-git-dir"], { cwd: repoRoot });
  const target = join(work, "history.git");
  mustGit(["clone", "--quiet", "--bare", REPOSITORY, target]);
  return target;
}

/** The full commit for what someone typed or an app recorded. */
export function findVersion(gitDir: string, version: string): string {
  const { ok, out } = git(["--git-dir", gitDir, "rev-parse", "--verify", "--quiet", `${version}^{commit}`]);
  if (!ok) throw new Error(`defect has no version ${version}. Give the commit the app was made from with --from`);
  return out.trim();
}

/** Whether `older` is part of `newer`'s history. */
export const comesBefore = (gitDir: string, older: string, newer: string): boolean =>
  git(["--git-dir", gitDir, "merge-base", "--is-ancestor", older, newer]).ok;

const MADE_INTO_APPS = ["cli", "backends", "checks", "AGENTS.md", "docs/SPEC.md", ".agents"];

/** The versions that changed what apps get, newest first, up to and including `newest`. */
export function pastVersions(gitDir: string, newest: string, limit: number): string[] {
  const args = ["--git-dir", gitDir, "log", "--first-parent", `--max-count=${limit}`, "--format=%H", newest, "--"];
  return mustGit([...args, ...MADE_INTO_APPS])
    .split("\n")
    .filter(Boolean);
}

type Manifest = { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

function run(command: string, args: string[], cwd: string): string {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${error?.message ?? (stderr || stdout)}`);
  return stdout;
}

/**
 * Gets a past version of Defect ready to run, and returns its program. It builds it from the history and not
 * through npx, because versions from before npx worked have to run too.
 */
function prepare(gitDir: string, version: string, work: string): string {
  const manifest: Manifest = JSON.parse(mustGit(["--git-dir", gitDir, "show", `${version}:cli/package.json`]));
  if (manifest.name === "dstack") throw new Error(`${short(version)} is from before dstack was renamed to Defect`);
  const packages = JSON.stringify({
    private: true,
    dependencies: { ...manifest.devDependencies, ...manifest.dependencies },
  });
  // Versions with the same packages share them. Node finds them in the folder above.
  const shared = join(work, createHash("sha256").update(packages).digest("hex").slice(0, 12));
  if (!existsSync(shared)) {
    mkdirSync(shared, { recursive: true });
    writeFileSync(join(shared, "package.json"), packages);
    run("npm", ["install", "--silent", "--no-audit", "--no-fund", "--ignore-scripts"], shared);
  }
  const folder = join(shared, version);
  const program = join(folder, "cli/dist/index.js");
  if (existsSync(program)) return program;
  mkdirSync(folder, { recursive: true });
  const env = { GIT_INDEX_FILE: join(shared, `${version}.index`) };
  mustGit(["--git-dir", gitDir, "--work-tree", folder, "read-tree", version], { env });
  mustGit(["--git-dir", gitDir, "--work-tree", folder, "checkout-index", "--all"], { cwd: folder, env });
  run(process.execPath, [join(shared, "node_modules/typescript/bin/tsc"), "-p", "cli/tsconfig.json"], folder);
  return program;
}

/** Makes an app with a past version of Defect, leaving out features that version did not have. */
export function makeWith(gitDir: string, version: string, options: NewOptions, work: string): void {
  const program = prepare(gitDir, version, work);
  const known = [...run(process.execPath, [program, "features"], work).matchAll(/^[* ] ([a-z][a-z0-9-]*) /gm)]
    .map((match) => match[1] ?? "")
    .filter((name) => name !== "web");
  const kept = known.filter((name) => options.features.includes(name));
  const left = known.filter((name) => !options.features.includes(name));
  const args = ["new", "--yes", "--name", options.name, "--dir", options.dir];
  args.push("--web", options.web, "--runtime", options.runtime);
  // Features are the server's, so an app without one takes neither flag.
  if (options.webOnly) args.push("--web-only");
  else if (kept.length > 0) args.push("--with", kept.join(","));
  if (!options.webOnly && left.length > 0) args.push("--without", left.join(","));
  if (options.multiTenant) args.push("--multi-tenant");
  if (options.style) args.push("--style", options.style);
  run(process.execPath, [program, ...args], work);
}
