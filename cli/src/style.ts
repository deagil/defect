import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readManifest, writeManifest } from "./change-feature.js";
import type { NewOptions } from "./index.js";
import { editPackage, type PackageJson } from "./package-json.js";
import type { Style } from "./packs.js";

/**
 * `defect new --preset` gives the web app a look from shadcn/create. shadcn does the work, in the app
 * Defect made, so its codes mean here what they mean on its own page.
 */

/** What shadcn writes in the web app. From then on these are the app's own, and `defect update` leaves them. */
export const STYLED_FILES = [
  "components.json",
  "src/styles.css",
  "app/globals.css",
  "src/lib/utils.ts",
  "lib/utils.ts",
  "src/components/ui",
  "components/ui",
].map((path) => `apps/web/${path}`);

/** The look every app starts with, as its preset code. See SPEC section 9. */
export const STARTING_PRESET = "b27Gcu70";

/** Packages of the look an app starts with, which another font or set of icons leaves unused. */
const FONT = "@fontsource-variable/geist";
const ICONS = "lucide-react";

const webPackage = (app: string): string => join(app, "apps/web/package.json");

function removePackages(app: string, names: string[]): void {
  editPackage(webPackage(app), (pkg) => {
    for (const name of names) delete pkg.dependencies?.[name];
  });
}

/** Whether the app's own pages use the package. The parts in components/ui are shadcn's, and have the new icons. */
function usesInPages(web: string, name: string): boolean {
  const files = readdirSync(web, { recursive: true, encoding: "utf8" }).filter(
    (file) => /\.tsx?$/.test(file) && !/node_modules|components[\\/]ui[\\/]/.test(file),
  );
  return files.some((file) => readFileSync(join(web, file), "utf8").includes(`"${name}"`));
}

/** Takes out the font and icons that the app started with, if its new look has others. */
function removeUnused(app: string): void {
  const web = join(app, "apps/web");
  const css = ["src/styles.css", "app/globals.css"].map((path) => join(web, path)).find((path) => existsSync(path));
  const text = css === undefined ? "" : readFileSync(css, "utf8");
  if (css !== undefined && !text.includes("Geist Variable")) {
    writeFileSync(css, text.replace(`@import "${FONT}";\n`, ""));
    removePackages(app, [FONT]);
  }
  const { iconLibrary }: { iconLibrary?: string } = JSON.parse(readFileSync(join(web, "components.json"), "utf8"));
  if (iconLibrary !== "lucide" && !usesInPages(web, ICONS)) removePackages(app, [ICONS]);
}

/** Leaves out of a remade app what the look of the real one took out, so that an update does not miss it. */
export function likeStyled(app: string, remade: string): void {
  const { dependencies = {} }: PackageJson = JSON.parse(readFileSync(webPackage(app), "utf8"));
  removePackages(
    remade,
    [FONT, ICONS].filter((name) => !(name in dependencies)),
  );
}

/** What is wrong with the preset asked for, if anything. Whether shadcn knows the code, only shadcn can say. */
export function presetProblem(preset: string, web?: string, style?: Style): string | undefined {
  if (web === "none") return "--preset styles the web app, and --web none leaves it out";
  if (style !== undefined && style !== "shadcn")
    return `--preset changes shadcn's look, and --style ${style} has its own`;
  if (!/^[a-zA-Z0-9]+$/.test(preset)) {
    return "--preset takes a code from https://ui.shadcn.com/create, or the name of a style, such as nova";
  }
  return undefined;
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
  const { preset, runtime } = options;
  if (preset === undefined) return true;
  // The base is the one the template has: shadcn stops to ask before it changes to another.
  const answers = ["--base", "ui-sdk", "--force", "--reinstall"];
  // The latest, because an older shadcn reads a code with a newer style in it as a different style.
  const init = ["--yes", "shadcn@latest", "init", "--cwd", "apps/web", "--preset", preset, ...answers];
  if (!run("npx", init)) return false;
  removeUnused(app);
  const manifest = readManifest(app);
  const web = { ...manifest.features.web, preset };
  writeManifest(app, { ...manifest, features: { ...manifest.features, web } });
  // Packages may have gone since the lockfile was written, and in CI pnpm refuses to change it unless told to.
  return runtime === "bun"
    ? run("bun", ["install"]) && run("bun", ["run", "format"])
    : run("pnpm", ["install", "--no-frozen-lockfile"]) && run("pnpm", ["run", "format"]);
}
