#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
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

const backends = new Set<Backend>(["classic", "effect"]);
const webs = new Set<Web>(["tanstack", "next", "none"]);
const runtimes = new Set<Runtime>(["bun", "node"]);

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

async function promptChoice<T extends string>(
  label: string,
  allowed: Set<T>,
  fallback: T,
  provided: string | undefined,
): Promise<T> {
  if (provided) {
    if (!allowed.has(provided as T)) {
      throw new Error(`${label} must be one of ${[...allowed].join(", ")}`);
    }
    return provided as T;
  }
  if (!stdin.isTTY) return fallback;
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const answer = (await rl.question(`${label} (${[...allowed].join("|")}) [${fallback}]: `)).trim();
    if (!answer) return fallback;
    if (!allowed.has(answer as T)) {
      throw new Error(`${label} must be one of ${[...allowed].join(", ")}`);
    }
    return answer as T;
  } finally {
    rl.close();
  }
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
  return { name, dir, backend, web, runtime };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] !== "new") {
    console.log("Usage: dstack new [--name NAME] [--dir DIR] [--backend classic|effect] [--web tanstack|next|none] [--runtime bun|node]");
    process.exit(args.length === 0 ? 0 : 1);
  }
  const options = await parseNew(args.slice(1));
  await scaffold(options);
  console.log(`created ${options.dir}`);
}

await main();
