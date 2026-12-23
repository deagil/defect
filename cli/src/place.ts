import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Where this copy of Defect is: its repository, or what npx downloaded. */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Where Defect's history is, for updating an app from the version it was made with. */
export const REPOSITORY = "https://github.com/deagil/defect.git";

/** Runs Defect from any folder without a copy of its repository. npm 12 refuses GitHub without the flag. */
export const COMMAND = "npx --allow-git=root github:deagil/defect";

export const INSIDE_DEFECT = "That is inside Defect's own repository. Give the app a folder of its own with --dir";

/** Whether a path is in the repository this copy of Defect runs from. */
export function isInDefect(path: string): boolean {
  const steps = relative(repoRoot, resolve(path));
  return !isAbsolute(steps) && steps.split(sep)[0] !== "..";
}

/** Where an app goes unless told: in this folder, or next to Defect when run inside Defect's repository. */
export function usualPlace(name: string): string {
  return isInDefect(process.cwd()) ? relative("", join(repoRoot, "..", name)) : name;
}
