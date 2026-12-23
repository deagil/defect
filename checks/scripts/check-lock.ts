// Fails when a file that Defect copied into checks/ was changed, removed, or added.
// The fingerprints are in checks/lock.json. A deliberate change goes through `defect lock`.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = process.cwd();
const lockPath = join(root, "checks/lock.json");

function readLock(): Record<string, string> {
  if (!existsSync(lockPath)) return {};
  const parsed: unknown = JSON.parse(readFileSync(lockPath, "utf8"));
  const files = parsed && typeof parsed === "object" && "files" in parsed ? parsed.files : undefined;
  if (!files || typeof files !== "object") return {};
  return Object.fromEntries(Object.entries(files).filter((entry) => typeof entry[1] === "string"));
}

const current = Object.fromEntries(
  readdirSync(join(root, "checks"), { recursive: true, encoding: "utf8" })
    .map((name) => join(root, "checks", name))
    .filter((path) => statSync(path).isFile())
    .map((path) => relative(root, path).split(sep).join("/"))
    .filter((path) => path !== "checks/lock.json")
    .map((path) => [
      path,
      createHash("sha256")
        .update(readFileSync(join(root, path)))
        .digest("hex"),
    ]),
);
const locked = readLock();

const problems = [
  ...(existsSync(lockPath) ? [] : ["checks/lock.json is missing"]),
  ...Object.keys(locked)
    .filter((path) => !(path in current))
    .map((path) => `${path} was removed`),
  ...Object.keys(current)
    .filter((path) => !(path in locked))
    .map((path) => `${path} was added`),
  ...Object.keys(current)
    .filter((path) => path in locked && locked[path] !== current[path])
    .map((path) => `${path} was changed`),
];

if (problems.length > 0) {
  console.error(
    [
      "The checks in checks/ come from Defect and are locked:",
      ...problems.map((problem) => `  ${problem}`),
      "Undo the change. Fix the code the check flagged instead of the check.",
      "If the check itself must change, change it in Defect, or run `defect lock` and say why in the pull request.",
    ].join("\n"),
  );
  process.exit(1);
}
