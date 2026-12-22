import { spawnSync } from "node:child_process";

/** The oldest Bun an app runs on. Older ones cannot start the server, and have no `bun check` or `bun fmt`. */
const OLDEST = [1, 5] as const;

/** What is wrong with a version of Bun, if anything. Undefined means Bun is not there. */
export function bunVersionProblem(version: string | undefined): string | undefined {
  if (version === undefined) return "Bun is not installed. Get it from https://bun.com, and then install the packages.";
  const [major = 0, minor = 0] = version.split(".").map(Number);
  if (major > OLDEST[0] || (major === OLDEST[0] && minor >= OLDEST[1])) return undefined;
  return `This app needs Bun ${OLDEST.join(".")} or newer, and you have ${version}. Run bun upgrade, and then install the packages.`;
}

export function bunProblem(): string | undefined {
  const { status, stdout } = spawnSync("bun", ["--version"], { encoding: "utf8" });
  return bunVersionProblem(status === 0 ? stdout.trim() : undefined);
}
