#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";
import { writeLock } from "./checks-lock.js";
import { scaffold } from "./scaffold.js";

export type Backend = "classic" | "effect";
export type Web = "tanstack" | "next" | "none";
export type Runtime = "bun" | "node";

export type NewOptions = {
  name: string;
  dir: string;
  backend: Backend;
  web: Web;
  runtime: Runtime;
};

const backends: Backend[] = ["classic", "effect"];
const webs: Web[] = ["tanstack", "next", "none"];
const runtimes: Runtime[] = ["bun", "node"];

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

async function promptChoice<T extends string>(
  label: string,
  allowed: T[],
  fallback: T,
  provided: string | undefined,
): Promise<T> {
  const answer = await promptText(`${label} (${allowed.join("|")})`, provided, fallback);
  const choice = allowed.find((option) => option === answer);
  if (!choice) throw new Error(`${label} must be one of ${allowed.join(", ")}`);
  return choice;
}

async function promptText(label: string, provided: string | undefined, fallback: string): Promise<string> {
  if (provided) return provided;
  if (!stdin.isTTY) return fallback;
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const answer = (await rl.question(`${label} [${fallback}]: `)).trim();
    return answer || fallback;
  } finally {
    rl.close();
  }
}

async function parseNew(args: string[]): Promise<NewOptions> {
  const name = await promptText("name", readFlag(args, "--name"), "app");
  const dir = await promptText("dir", readFlag(args, "--dir"), name);
  const backend = await promptChoice("backend", backends, "classic", readFlag(args, "--backend"));
  const web = await promptChoice("web", webs, "tanstack", readFlag(args, "--web"));
  const runtime = await promptChoice("runtime", runtimes, "bun", readFlag(args, "--runtime"));
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error("name may contain only lowercase letters, digits and hyphens");
  }
  return { name, dir, backend, web, runtime };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === "lock") {
    const dir = resolve(readFlag(args, "--dir") ?? ".");
    writeLock(dir);
    console.log(`updated ${dir}/checks/lock.json. Say why the checks changed in the pull request.`);
    return;
  }
  if (args[0] !== "new") {
    console.log(
      [
        "Usage:",
        "  dstack new [--name NAME] [--dir DIR] [--backend classic|effect] [--web tanstack|next|none] [--runtime bun|node]",
        "  dstack lock [--dir DIR]   record the current checks/ files as the locked ones",
      ].join("\n"),
    );
    process.exit(args.length === 0 ? 0 : 1);
  }
  const options = await parseNew(args.slice(1));
  scaffold(options);
  const tool = options.runtime === "bun" ? "bun" : "pnpm";
  console.log(`created ${options.dir}\n\nNext:\n  cd ${options.dir}\n  ${tool} install\n  ${tool} run dev`);
  if (options.backend === "effect") console.log("\nThe effect backend is experimental.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
