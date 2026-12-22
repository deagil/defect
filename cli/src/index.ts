#!/usr/bin/env node
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { log } from "@clack/prompts";
import { ask, type Database, finish, type Given, nameProblem, usualFeatures } from "./ask.js";
import { writeLock } from "./checks-lock.js";
import { createDatabase } from "./database.js";
import { bunProblem } from "./bun-version.js";
import { addFeature, features, findFeature, readManifest, removeFeature, type WebTemplate } from "./features.js";
import { COMMAND, usualPlace } from "./place.js";
import { scaffold } from "./scaffold.js";

export type Web = "tanstack" | "next" | "none";
export type Runtime = "bun" | "node";

export type NewOptions = {
  name: string;
  dir: string;
  web: Web;
  runtime: Runtime;
  /** Server features to keep, besides web. */
  features: string[];
  /** Fixed when the app is made: every table has an org_id, and organisations never see each other's rows. */
  multiTenant?: boolean;
  /** The address for .env. Without one, it is that of the Postgres in the app's compose.yaml. */
  databaseUrl?: string;
};

const webs: Web[] = ["tanstack", "next", "none"];
const runtimes: Runtime[] = ["bun", "node"];

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

function readChoice<T extends string>(args: string[], flag: string, allowed: T[]): T | undefined {
  const given = readFlag(args, flag);
  if (given === undefined) return undefined;
  const choice = allowed.find((option) => option === given);
  if (!choice) throw new Error(`${flag} must be one of ${allowed.join(", ")}`);
  return choice;
}

/** The features asked for with --with and --without, or undefined if neither was given. */
function readFeatures(args: string[]): string[] | undefined {
  if (!args.includes("--with") && !args.includes("--without")) return undefined;
  const list = (flag: string) => (readFlag(args, flag) ?? "").split(",").filter(Boolean);
  const without = list("--without");
  const chosen = new Set([...usualFeatures, ...list("--with")]);
  for (const feature of [...chosen, ...without]) findFeature(feature);
  if (chosen.has("web") || without.includes("web")) throw new Error("Choose the web app with --web, not --with");
  return [...chosen].filter((feature) => !without.includes(feature));
}

function readGiven(args: string[]): Given {
  if (args.includes("--backend")) {
    throw new Error("--backend is gone: every app uses Effect. The classic backend is on the classic branch of dstack");
  }
  const name = readFlag(args, "--name");
  const problem = name === undefined ? undefined : nameProblem(name);
  if (problem) throw new Error(`--name: ${problem}`);
  return {
    name,
    dir: readFlag(args, "--dir"),
    web: readChoice(args, "--web", webs),
    runtime: readChoice(args, "--runtime", runtimes),
    features: readFeatures(args),
    multiTenant: args.includes("--multi-tenant") ? true : undefined,
  };
}

/** Asks for what is missing if there is someone to ask, and otherwise takes the usual answers. */
async function newApp(args: string[]): Promise<void> {
  const given = readGiven(args);
  // With these three given, the command is already complete, as it is when pasted from elsewhere.
  const complete = given.name !== undefined && given.web !== undefined && given.runtime !== undefined;
  const asking = !complete && !args.includes("--yes") && stdin.isTTY && stdout.isTTY;
  if (!asking) {
    const name = given.name ?? "app";
    const { dir = usualPlace(name), web = "tanstack", runtime = "bun", multiTenant = false } = given;
    const options = { name, dir, web, runtime, multiTenant, features: given.features ?? usualFeatures };
    scaffold(options);
    const tool = runtime === "bun" ? "bun" : "pnpm";
    const problem = runtime === "bun" ? bunProblem() : undefined;
    if (problem) console.warn(problem);
    console.log(
      `created ${dir}\n\nNext:\n  cd ${dir}\n  ${tool} install\n  docker compose up -d --wait   # or set DATABASE_URL in .env\n  ${tool} run dev`,
    );
    return;
  }
  const answers = await ask(given);
  if (!answers) {
    process.exitCode = 1;
    return;
  }
  const { install } = answers;
  const options = await makeDatabase(answers.options, answers.database);
  scaffold(options);
  log.success(`Made ${options.dir}`);
  const problem = options.runtime === "bun" ? bunProblem() : undefined;
  if (problem) log.warn(problem);
  finish(options, { installed: install && !problem && installPackages(options), found: answers.database.found });
}

/** Makes the database if asked to. Without it the app is still made, with the usual address. */
async function makeDatabase(options: NewOptions, { create }: Database): Promise<NewOptions> {
  if (!create || options.databaseUrl === undefined) return options;
  try {
    await createDatabase(options.databaseUrl);
    log.success(`Made the database ${options.name}`);
    return options;
  } catch (error) {
    log.warn(`The database was not made: ${error instanceof Error ? error.message : String(error)}`);
    const { databaseUrl: _unmade, ...rest } = options;
    return rest;
  }
}

function installPackages(options: NewOptions): boolean {
  const tool = options.runtime === "bun" ? "bun" : "pnpm";
  log.step(`${tool} install`);
  const { status } = spawnSync(tool, ["install"], { cwd: resolve(options.dir), stdio: "inherit" });
  if (status !== 0) log.warn(`${tool} install did not finish. The app is there, so you can run it again.`);
  return status === 0;
}

const USAGE = [
  "Usage:",
  "  dstack new                                            asks what you want, step by step",
  "  dstack new [--name NAME] [--dir DIR] [--web tanstack|next|none] [--runtime bun|node]",
  "             [--with FEATURE,...] [--without FEATURE,...] [--multi-tenant] [--yes]",
  "  dstack add FEATURE [--web tanstack|next] [--dir DIR]   add a feature to an app",
  "  dstack remove FEATURE [--dir DIR]                     remove a feature and its code",
  "  dstack features [--dir DIR]                           list features, and which the app has",
  "  dstack lock [--dir DIR]   record the current checks/ files as the locked ones",
  "",
  "`new` asks for what the flags leave out. With --yes, or with --name, --web and --runtime, it asks nothing.",
  "To run it from any folder, without a copy of its repository:",
  `  ${COMMAND} new`,
  "",
  "The runtime and --multi-tenant are fixed when the app is made. Features can be added or removed later.",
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
  await newApp(args.slice(1));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
