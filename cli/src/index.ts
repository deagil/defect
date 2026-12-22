#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { writeLock } from "./checks-lock.js";
import { addFeature, features, findFeature, readManifest, removeFeature, type WebTemplate } from "./features.js";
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
  /** Server features to keep, besides web. */
  features: string[];
  /** Fixed when the app is made: every table has an org_id, and organisations never see each other's rows. */
  multiTenant?: boolean;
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
  const list = (flag: string) => (readFlag(args, flag) ?? "").split(",").filter(Boolean);
  const without = list("--without");
  const chosen = new Set([...features.filter((f) => f.onByDefault).map((f) => f.name), ...list("--with")]);
  for (const feature of [...chosen, ...without]) findFeature(feature);
  if (chosen.has("web") || without.includes("web")) throw new Error("Choose the web app with --web, not --with");
  return {
    name,
    dir,
    backend,
    web,
    runtime,
    features: [...chosen].filter((feature) => !without.includes(feature)),
    multiTenant: args.includes("--multi-tenant"),
  };
}

const USAGE = [
  "Usage:",
  "  dstack new [--name NAME] [--dir DIR] [--backend classic|effect] [--web tanstack|next|none] [--runtime bun|node]",
  "             [--with FEATURE,...] [--without FEATURE,...] [--multi-tenant]",
  "  dstack add FEATURE [--web tanstack|next] [--dir DIR]   add a feature to an app",
  "  dstack remove FEATURE [--dir DIR]                     remove a feature and its code",
  "  dstack features [--dir DIR]                           list features, and which the app has",
  "  dstack lock [--dir DIR]   record the current checks/ files as the locked ones",
  "",
  "The backend, the runtime and --multi-tenant are fixed when the app is made. Features can be added or removed later.",
  "With --multi-tenant, the app serves many organisations from one database and keeps their rows apart.",
].join("\n");

/** Regenerates generated/ if the app's packages are installed, since a feature can change the actions. */
function regenerate(app: string): void {
  if (!existsSync(join(app, "apps/server/node_modules"))) {
    console.log("Install the packages, then run spec:generate.");
    return;
  }
  const tool = readManifest(app).runtime === "bun" ? "bun" : "pnpm";
  spawnSync(tool, tool === "bun" ? ["run", "spec:generate"] : ["spec:generate"], { cwd: app, stdio: "inherit" });
}

function changeFeature(args: string[], add: boolean): void {
  const name = args[1];
  if (!name || name.startsWith("--")) throw new Error(`Name the feature: dstack ${add ? "add" : "remove"} FEATURE`);
  const app = resolve(readFlag(args, "--dir") ?? ".");
  const template = readFlag(args, "--web");
  if (template !== undefined && template !== "tanstack" && template !== "next") {
    throw new Error("--web must be tanstack or next");
  }
  const options: { template?: WebTemplate } = name === "web" ? { template: template ?? "tanstack" } : {};
  const change = add ? addFeature(app, name, options) : removeFeature(app, name);
  console.log(change.message);
  if (change.changed) {
    regenerate(app);
    console.log("Install the packages again, so the lockfile matches.");
  }
}

function listFeatures(args: string[]): void {
  const app = resolve(readFlag(args, "--dir") ?? ".");
  const installed = existsSync(join(app, "dstack.json")) ? readManifest(app).features : {};
  for (const feature of features) {
    const mark = feature.name in installed ? "*" : " ";
    console.log(`${mark} ${feature.name.padEnd(6)} ${feature.summary}`);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === "lock") {
    const dir = resolve(readFlag(args, "--dir") ?? ".");
    writeLock(dir);
    console.log(`updated ${dir}/checks/lock.json. Say why the checks changed in the pull request.`);
    return;
  }
  if (args[0] === "add" || args[0] === "remove") {
    changeFeature(args, args[0] === "add");
    return;
  }
  if (args[0] === "features") {
    listFeatures(args);
    return;
  }
  if (args[0] !== "new") {
    console.log(USAGE);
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
