import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Where an app keeps the fingerprints of the files dstack copied into checks/. */
export const LOCK_FILE = "checks/lock.json";

/**
 * SHA-256 of every file under checks/ except the lock itself, keyed by its path from the app root.
 * checks/scripts/check-lock.ts computes the same thing, so keep the two in step.
 */
export function fingerprints(appDir: string): Record<string, string> {
  const folder = join(appDir, "checks");
  const paths = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => relative(appDir, path).split(sep).join("/"))
    .filter((path) => path !== LOCK_FILE)
    .toSorted();
  return Object.fromEntries(
    paths.map((path) => [
      path,
      createHash("sha256")
        .update(readFileSync(join(appDir, path)))
        .digest("hex"),
    ]),
  );
}

export function lockText(appDir: string): string {
  const lock = {
    about: "Fingerprints of the files dstack copied into checks/. quality:fast fails if one changes. See AGENTS.md.",
    files: fingerprints(appDir),
  };
  return `${JSON.stringify(lock, null, 2)}\n`;
}

export function writeLock(appDir: string): void {
  writeFileSync(join(appDir, LOCK_FILE), lockText(appDir));
}
