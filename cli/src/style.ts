import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { readManifest, writeManifest } from "./change-feature.js";
import type { NewOptions } from "./index.js";
import { editPackage } from "./package-json.js";

/**
 * `dstack new --preset` gives the web app a look from shadcn/create. shadcn does the work, in the app
 * dstack made, so its codes mean here what they mean on its own page.
 */

/** What shadcn writes in the web app. From then on these are the app's own, and `dstack update` leaves them. */
export const STYLED_FILES = [
  "components.json",
  "src/styles.css",
  "app/globals.css",
  "src/lib/utils.ts",
  "lib/utils.ts",
  "src/components/ui",
  "components/ui",
].map((path) => `apps/web/${path}`);

/** What the template's own `cn` needs. shadcn puts its `cn` package in their place. */
const REPLACED_PACKAGES = ["clsx", "tailwind-merge"];

export function removeReplaced(app: string): void {
  editPackage(join(app, "apps/web/package.json"), (pkg) => {
    for (const name of REPLACED_PACKAGES) delete pkg.dependencies?.[name];
  });
}

/** What is wrong with the style asked for, if anything. Whether shadcn knows the code, only shadcn can say. */
export function styleProblem(options: { preset?: string; pointer?: boolean; web?: string }): string | undefined {
  const { preset, pointer, web } = options;
  if (preset === undefined) return pointer ? "--pointer is part of a style. Give one with --preset" : undefined;
  if (web === "none") return "--preset styles the web app, and --web none leaves it out";
  if (!/^[a-zA-Z0-9]+$/.test(preset)) {
    return "--preset takes a code from https://ui.shadcn.com/create, or the name of a style, such as nova";
  }
  return undefined;
}

/** Just the style from some options, with nothing in it if they have none. */
export function styleOf({ preset, pointer }: { preset?: string; pointer?: boolean }): {
  preset?: string;
  pointer?: boolean;
} {
  return preset === undefined ? {} : { preset, ...(pointer ? { pointer } : {}) };
}

/** Runs a program in the app, and says whether it worked. */
export type Run = (command: string, args: string[]) => boolean;

const runIn =
  (cwd: string): Run =>
  (command, args) =>
    spawnSync(command, args, { cwd, stdio: "inherit" }).status === 0;

/**
 * Styles an app that has just been made and installed. It has to be installed, because shadcn tells
 * from the lockfile which package manager to use, and takes npm if there is none.
 */
export function applyStyle(app: string, options: NewOptions, run: Run = runIn(app)): boolean {
  const { preset, pointer, runtime } = options;
  if (preset === undefined) return true;
  // The template counts as radix to shadcn, which stops to ask before it changes to another base.
  const answers = ["--base", "radix", "--force", "--reinstall", ...(pointer ? ["--pointer"] : [])];
  // The latest, because an older shadcn reads a code with a newer style in it as a different style.
  const init = ["--yes", "shadcn@latest", "init", "--cwd", "apps/web", "--preset", preset, ...answers];
  if (!run("npx", init)) return false;
  removeReplaced(app);
  const manifest = readManifest(app);
  const web = { ...manifest.features.web, ...styleOf(options) };
  writeManifest(app, { ...manifest, features: { ...manifest.features, web } });
  const tool = runtime === "bun" ? "bun" : "pnpm";
  return run(tool, ["install"]) && run(tool, ["run", "format"]);
}
