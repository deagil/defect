import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { confirm, isCancel } from "@clack/prompts";
import { ENV_FILE } from "./app-files.js";
import { MANIFEST, readManifest, writeManifest } from "./change-feature.js";
import { fingerprints, LOCK_FILE, lockText } from "./checks-lock.js";
import type { AppManifest } from "./features/feature.js";
import type { NewOptions } from "./index.js";
import { rebasePackage } from "./merge-package.js";
import { COMMAND } from "./place.js";
import { scaffold } from "./scaffold.js";
import { likeStyled, STYLED_FILES } from "./style.js";
import * as versions from "./versions.js";
import { git, mustGit, short } from "./versions.js";

/**
 * `defect update` makes the app twice, with the version of Defect it came from and with this one. What
 * differs is what Defect changed, and git merges that into the app. The result is staged, not committed.
 */

/** Files that git does not merge: the app's own from the start, or written again from others. */
const NOT_MERGED = [
  // The app's own once it is made.
  "README.md",
  "apps/web/src/routes/index.tsx",
  "apps/web/src/routes/_app/index.tsx",
  "apps/web/app/page.tsx",
  // Written again from the app's actions and pages.
  "apps/server/src/generated",
  "apps/web/src/routeTree.gen.ts",
  // Written below, once the rest is merged.
  MANIFEST,
  LOCK_FILE,
  ".env",
  ".git",
];
const PACKAGES = ["package.json", "apps/server/package.json", "apps/web/package.json"];

export type Updated = {
  /** Changed by Defect only. */
  updated: string[];
  /** Changed by both, without touching the same lines. */
  merged: string[];
  /** Changed by both in the same place, for the owner to settle. */
  conflicts: string[];
  /** Settings .env.example did not have before. */
  settings: string[];
  /** Whether Defect or a feature brought a migration. */
  migrations: boolean;
  /** Whether pages of a TanStack app came or went, which its route tree must then list. */
  routes: boolean;
  /** Features that the app's own now require. */
  features: string[];
};

const isRoute = (path: string): boolean => path.startsWith("apps/web/src/routes/");
const read = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
const lines = (text: string): string[] => text.split("\0").filter(Boolean);

function optionsFor(manifest: AppManifest, dir: string): NewOptions {
  return {
    name: manifest.name,
    dir,
    runtime: manifest.runtime,
    web: manifest.features.web ? (manifest.features.web.template ?? "tanstack") : "none",
    features: Object.keys(manifest.features).filter((name) => name !== "web"),
    multiTenant: manifest.multiTenant ?? false,
    ...(manifest.webOnly ? { webOnly: true } : {}),
    ...(manifest.features.web?.style ? { style: manifest.features.web.style } : {}),
  };
}

/** Says why the app cannot be updated right now, before anything is made or changed. */
function checkRepository(app: string): void {
  const top = git(["rev-parse", "--show-toplevel"], { cwd: app });
  if (!top.ok || realpathSync(top.out.trim()) !== realpathSync(app)) {
    throw new Error(`${app} is not the top folder of a git repository. The update is merged with git, so it needs one`);
  }
  if (!git(["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: app }).ok) {
    throw new Error("Commit the app first, so that the update can be undone");
  }
  if (mustGit(["status", "--porcelain"], { cwd: app }) !== "") {
    throw new Error(
      "The app has changes that are not committed. Commit or stash them first, so that the update can be undone",
    );
  }
}

/** Saves a folder in the app's repository as a commit that no branch has. */
function commitFolder(app: string, folder: string, work: string, parent?: string): string {
  const gitDir = mustGit(["rev-parse", "--absolute-git-dir"], { cwd: app });
  const env = {
    GIT_INDEX_FILE: join(work, "index"),
    GIT_AUTHOR_NAME: "defect",
    GIT_AUTHOR_EMAIL: "defect@localhost",
    GIT_COMMITTER_NAME: "defect",
    GIT_COMMITTER_EMAIL: "defect@localhost",
  };
  rmSync(env.GIT_INDEX_FILE, { force: true });
  const args = ["--git-dir", gitDir, "--work-tree", folder];
  // Even what the owner's git ignores elsewhere, so that both versions have the same files.
  mustGit([...args, "add", "--all", "--force", "."], { cwd: folder, env });
  const tree = mustGit([...args, "write-tree"], { cwd: folder, env });
  return mustGit([...args, "commit-tree", tree, "-m", "defect", ...(parent ? ["-p", parent] : [])], { env });
}

/** The files that differ between two commits, each by its path in the second, or in the first if it is gone. */
function changed(app: string, from: string, to: string): { path: string; was: string; status: string }[] {
  const parts = lines(mustGit(["diff-tree", "-r", "-z", "-M", "--name-status", from, to], { cwd: app }));
  const found = [];
  for (let index = 0; index < parts.length;) {
    const status = (parts[index] ?? "")[0] ?? "";
    const was = parts[index + 1] ?? "";
    const path = status === "R" ? (parts[index + 2] ?? "") : was;
    found.push({ path, was, status });
    index += status === "R" ? 3 : 2;
  }
  return found;
}

/** The names of the settings in an .env.example, set or commented out. */
const settingsIn = (text = ""): string[] =>
  [...text.matchAll(/^(?:# ?)?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1] ?? "");

/**
 * Writes the lock for the merged checks. A check that was changed without `defect lock` keeps its old
 * fingerprint, and so does one with a conflict, so `quality:fast` goes on failing for both.
 */
function relock(app: string, before: Record<string, string>, conflicts: string[]): void {
  const parsed: { files?: Record<string, string> } = JSON.parse(read(join(app, LOCK_FILE)) ?? "{}");
  const locked = parsed.files ?? {};
  const lock: { files: Record<string, string> } = JSON.parse(lockText(app));
  const paths = new Set([...Object.keys(before), ...Object.keys(locked)]);
  for (const path of [...[...paths].filter((each) => before[each] !== locked[each]), ...conflicts]) {
    if (locked[path] === undefined) delete lock.files[path];
    else lock.files[path] = locked[path];
  }
  writeFileSync(join(app, LOCK_FILE), `${JSON.stringify(lock, null, 2)}\n`);
}

/** Merges what changed between two versions into the app. `makeOld` makes it with the version it came from. */
export function mergeUpdate(app: string, version: string, makeOld: (options: NewOptions) => void): Updated {
  checkRepository(app);
  const manifest = readManifest(app);
  const work = mkdtempSync(join(tmpdir(), "defect-update-"));
  try {
    const [older, newer] = [join(work, "older"), join(work, "newer")];
    makeOld(optionsFor(manifest, older));
    scaffold(optionsFor(manifest, newer));
    const { features } = readManifest(newer);

    const known = settingsIn(read(join(older, ENV_FILE)));
    const settings = settingsIn(read(join(newer, ENV_FILE))).filter((name) => !known.includes(name));
    const styled = manifest.features.web?.preset !== undefined;
    if (styled) for (const folder of [older, newer]) likeStyled(app, folder);
    for (const path of styled ? [...NOT_MERGED, ...STYLED_FILES] : NOT_MERGED) {
      for (const folder of [older, newer]) rmSync(join(folder, path), { recursive: true, force: true });
    }
    const editedPackages = new Set<string>();
    for (const path of PACKAGES) {
      const [base, ours, theirs] = [older, app, newer].map((folder) => read(join(folder, path)));
      if (base === undefined || ours === undefined || theirs === undefined) continue;
      if (base !== ours) editedPackages.add(path);
      const rebased = rebasePackage(base, ours, theirs);
      writeFileSync(join(older, path), rebased.base);
      writeFileSync(join(newer, path), rebased.theirs);
    }

    const head = mustGit(["rev-parse", "HEAD"], { cwd: app });
    const from = commitFolder(app, older, work);
    const to = commitFolder(app, newer, work, from);
    const checksBefore = fingerprints(app);
    // Git would otherwise take Defect moving its first migration to mean that the app's move too.
    const config = ["-c", "merge.directoryRenames=false", "-c", "merge.renames=true"];
    const merge = git([...config, "merge-recursive", from, "--", head, to], {
      cwd: app,
      env: { [`GITHEAD_${head}`]: "your app", [`GITHEAD_${to}`]: `defect ${short(version)}` },
    });
    const unmerged = lines(mustGit(["ls-files", "--unmerged", "-z"], { cwd: app })).map(
      (line) => line.split("\t")[1] ?? "",
    );
    const conflicts = [...new Set(unmerged)].toSorted();
    if (!merge.ok && conflicts.length === 0) {
      throw new Error(`git could not merge the update, and nothing has changed:\n${merge.problem || merge.out}`);
    }

    relock(
      app,
      checksBefore,
      conflicts.filter((path) => path.startsWith("checks/")),
    );
    writeManifest(app, { ...manifest, features: { ...features, ...manifest.features }, version });
    mustGit(["add", "--", LOCK_FILE, MANIFEST], { cwd: app });

    const theirs = changed(app, from, to);
    const own = new Set([...changed(app, from, head).flatMap(({ path, was }) => [path, was]), ...editedPackages]);
    const settled = theirs.filter(({ path, was }) => !conflicts.includes(path) && !conflicts.includes(was));
    const both = settled.filter(({ path, was }) => own.has(path) || own.has(was));
    // Where the app already had the very same change, there is nothing to check.
    const alike = new Set(changed(app, head, to).flatMap(({ path, was }) => [path, was]));
    return {
      updated: settled.filter((each) => !both.includes(each)).map(({ path }) => path),
      merged: both.filter(({ path }) => alike.has(path)).map(({ path }) => path),
      conflicts,
      settings,
      migrations: theirs.some(({ path, status }) => status === "A" && /\/migrations\/.+\.sql$/.test(path)),
      routes: theirs.some(({ path, was, status }) => status !== "M" && [path, was].some(isRoute)),
      features: Object.keys(features).filter((name) => !manifest.features[name]),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const count = (files: string[], one: string, many: string): string =>
  `${files.length} ${files.length === 1 ? one : many}`;
const list = (files: string[]): string[] => files.map((file) => `      ${file}`);

/** What to tell the owner, once the update is merged. */
export function report(app: string, from: string, to: string, result: Updated): string {
  const { runtime, name, webOnly } = readManifest(app);
  const run = runtime === "bun" ? "bun" : "pnpm";
  const checks = result.conflicts.some((path) => path.startsWith("checks/"));
  const steps = [
    ...(result.conflicts.length > 0
      ? [`fix ${result.conflicts.length === 1 ? "that file" : "those files"} and git add`]
      : []),
    ...(checks ? ["defect lock"] : []),
    `${run} install`,
    ...(webOnly ? [] : [`${run} spec:generate`]),
    // Building writes the route tree again. The type check fails on a page it does not list.
    ...(result.routes ? [`${run} run ${run === "bun" ? "--cwd" : "--dir"} apps/web build`] : []),
    `${run} quality:full`,
  ];
  return [
    `Updated ${name} from ${short(from)} to ${short(to)}`,
    "",
    `  ${count(result.updated, "file", "files")} updated`,
    ...(result.merged.length > 0
      ? [
          `  ${count(result.merged, "file has", "files have")} your changes and Defect's. Check:`,
          ...list(result.merged),
        ]
      : []),
    ...(result.conflicts.length > 0
      ? [`  ${count(result.conflicts, "file needs", "files need")} you to choose:`, ...list(result.conflicts)]
      : []),
    ...(result.features.length > 0 ? [`  Added ${result.features.join(" and ")}, which a feature now requires`] : []),
    ...(result.settings.length > 0
      ? [`  New settings in ${ENV_FILE}, to copy to .env if you need them: ${result.settings.join(", ")}`]
      : []),
    ...(result.migrations ? ["  New migrations run when the server next starts"] : []),
    "",
    `Next: ${steps.join(", then ")}. Then commit.`,
    "To undo everything before you commit: git reset --merge",
  ].join("\n");
}

/** Adding a feature takes its code from this version of Defect, which may not fit an app that is behind. */
export function requireCurrent(app: string): void {
  const current = versions.currentVersion();
  if (current === undefined || readManifest(app).version === current) return;
  throw new Error(
    `The app is not up to date with this version of Defect. Run this first, and commit:\n  ${COMMAND} update`,
  );
}

/** How many past versions to compare an app with. */
const COMPARED = 30;

/** How many of the files a folder has are missing from a commit of the app, or different there. */
function distance(app: string, commit: string, folder: string, work: string): number {
  for (const path of [MANIFEST, ".env", ".git"]) rmSync(join(folder, path), { recursive: true, force: true });
  return changed(app, commitFolder(app, folder, work), commit).filter(({ status }) => status !== "A").length;
}

/**
 * The version an app that recorded none is closest to. It is compared as it was first committed, before
 * its owner changed much. Between equals the oldest wins: starting too early shows changes the app
 * already has, which merge by themselves, while starting too late would leave fixes out unseen.
 */
function closest(app: string, gitDir: string, newest: string, work: string): { version: string; differs: number } {
  const root = mustGit(["rev-list", "--max-parents=0", "HEAD"], { cwd: app }).split("\n").at(-1) ?? "HEAD";
  const manifest = readManifest(app);
  let best: { version: string; differs: number } | undefined;
  for (const version of versions.pastVersions(gitDir, newest, COMPARED)) {
    const dir = join(work, `app-${short(version)}`);
    try {
      versions.makeWith(gitDir, version, optionsFor(manifest, dir), work);
    } catch {
      // Too old to make an app like this one.
      continue;
    }
    const differs = distance(app, root, dir, work);
    if (!best || differs <= best.differs) best = { version, differs };
  }
  if (!best)
    throw new Error("No past version of Defect makes an app like this. Give the commit it was made from with --from");
  return best;
}

/** `defect update` */
export async function update(app: string, given?: string): Promise<void> {
  const target = versions.currentVersion();
  if (!target) throw new Error(`This copy of Defect does not know its version. Run ${COMMAND} update`);
  const manifest = readManifest(app);
  checkRepository(app);
  if (manifest.version === target) {
    console.log("Already up to date.");
    return;
  }
  const work = mkdtempSync(join(tmpdir(), "defect-versions-"));
  try {
    const gitDir = versions.history(work);
    let from = given ?? manifest.version;
    if (!from) {
      console.log("This app has no version recorded. Comparing it with past versions of Defect, which takes a minute.");
      const { version, differs } = closest(app, gitDir, target, work);
      const title = mustGit(["--git-dir", gitDir, "log", "-1", "--format=%h of %ad", "--date=short", version]);
      const match = differs === 0 ? "It matches" : `It is closest to`;
      const found = `${match} ${title}${differs === 0 ? "" : `, with ${differs} files different`}.`;
      if (!stdin.isTTY || !stdout.isTTY) {
        console.log(`${found} To update from there:\n  ${COMMAND} update --from ${short(version)}`);
        process.exitCode = 1;
        return;
      }
      const agreed = await confirm({ message: `${found} Update from there?` });
      if (isCancel(agreed) || !agreed) {
        console.log("Nothing has changed. If you know the commit it was made from, give it with --from.");
        return;
      }
      from = version;
    }
    const start = versions.findVersion(gitDir, from);
    if (!versions.comesBefore(gitDir, start, target)) {
      throw new Error(`${short(start)} is not in the history of this version of Defect, ${short(target)}`);
    }
    const result = mergeUpdate(app, target, (options) => versions.makeWith(gitDir, start, options, work));
    console.log(report(app, start, target, result));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
