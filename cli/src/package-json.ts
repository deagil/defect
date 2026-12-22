import { readFileSync, writeFileSync } from "node:fs";

export type PackageJson = {
  name: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

export function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function editPackage(path: string, edit: (manifest: PackageJson) => void): void {
  const manifest: PackageJson = JSON.parse(readFileSync(path, "utf8"));
  edit(manifest);
  writeJson(path, manifest);
}

/** In the order the formatter wants, so a package added by dstack leaves the file formatted. */
export function sorted(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)));
}
