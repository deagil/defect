#!/usr/bin/env node
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { log } from "@clack/prompts";
import { asksForHelp, checkArgs } from "./args.js";
import { ask, asCommand, finish, type Given, nameProblem, specIsStale, styleOption, usualFeatures } from "./ask.js";
import { writeLock } from "./checks-lock.js";
import { bunProblem } from "./bun-version.js";
import { addFeature, MANIFEST, readManifest, refuseOldApp, refuseUnfit, removeFeature } from "./change-feature.js";
import type { WebTemplate } from "./features/feature.js";
import { choose, features, findFeature, worksWith } from "./features/index.js";
import { offeredPacks, packs, type Style } from "./packs.js";
import { COMMAND, usualPlace } from "./place.js";
import { scaffold } from "./scaffold.js";
import { applyStyle, presetProblem } from "./style.js";
import { requireCurrent, update } from "./update.js";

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
  /** Fixed when the app is made: no server, and so no database, sign-in or features. See web-only.ts. */
  webOnly?: boolean;
  /** A code from shadcn/create, or the name of one of its styles, for the web app. */
  preset?: string;
  /** The style pack of the web app. Left out for shadcn's own look. */
  style?: Style;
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
  return choose([...chosen], without);
}

function readGiven(args: string[]): Given {
  if (args.includes("--backend")) {
    throw new Error("--backend is gone: every app uses Effect. The classic backend is on the classic branch of Defect");
  }
  const name = readFlag(args, "--name");
  const problem = name === undefined ? undefined : nameProblem(name);
  if (problem) throw new Error(`--name: ${problem}`);
  const web = readChoice(args, "--web", webs);
  const webOnly = args.includes("--web-only");
  if (webOnly && web === "none") throw new Error("--web-only makes only a web app, and --web none leaves it out");
  const forServer = ["--with", "--without", "--multi-tenant"].find((flag) => args.includes(flag));
  if (webOnly && forServer) throw new Error(`${forServer} is about the server, and --web-only leaves it out`);
  const preset = args.includes("--preset") ? (readFlag(args, "--preset") ?? "") : undefined;
  const chosen = readFeatures(args);
  const unfit = (chosen ?? []).map(findFeature).find((feature) => web !== undefined && !worksWith(feature, web));
  if (unfit) throw new Error(`--with ${unfit.name} needs --web ${unfit.template}`);
  const named = readFlag(args, "--style");
  const style = packs.find((pack) => pack.name === named)?.name;
  if (args.includes("--style") && style === undefined) {
    throw new Error(`--style must be one of ${offeredPacks.map((pack) => pack.name).join(", ")}`);
  }
  const wrong = preset === undefined ? undefined : presetProblem(preset, web, style);
  if (wrong) throw new Error(wrong);
  if (style !== undefined && web === "none")
    throw new Error("--style is for the web app, and --web none leaves it out");
  return {
    ...(preset === undefined ? {} : { preset }),
    style,
    name,
    dir: readFlag(args, "--dir"),
    web,
    runtime: readChoice(args, "--runtime", runtimes),
    features: chosen,
    webOnly: webOnly ? true : undefined,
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
    const { dir = usualPlace(name), web = "tanstack", runtime = "bun", multiTenant = false, webOnly } = given;
    const chosen = webOnly ? [] : (given.features ?? usualFeatures);
    const options = {
      name,
      dir,
      web,
      runtime,
      multiTenant,
      features: chosen,
      ...(webOnly ? { webOnly } : {}),
      ...(given.preset === undefined ? {} : { preset: given.preset }),
      ...styleOption(given.style),
    };
    make(options);
    const tool = runtime === "bun" ? "bun" : "pnpm";
    const dev = webOnly ? `${tool} dev` : `${tool} dev   # needs Docker, for the database`;
    if (options.preset !== undefined) {
      if (!installPackages(options)) process.exitCode = 1;
      else console.log(`created ${dir}\n\nNext:\n  cd ${dir}\n  ${dev}`);
      return;
    }
    const problem = runtime === "bun" ? bunProblem() : undefined;
    if (problem) console.warn(problem);
    const generate = specIsStale(options) ? `  ${tool} spec:generate\n` : "";
    console.log(`created ${dir}\n\nNext:\n  cd ${dir}\n  ${tool} install\n${generate}  ${dev}`);
    return;
  }
  const answers = await ask(given);
  if (!answers) {
    process.exitCode = 1;
    return;
  }
  const { options, install } = answers;
  make(options);
  log.success(`Made ${options.dir}`);
  const problem = options.runtime === "bun" ? bunProblem() : undefined;
  if (problem) log.warn(problem);
  finish(options, install && !problem && installPackages(options));
}

function make(options: NewOptions): void {
  // A style goes on once the packages are installed, so without Bun it would be left out.
  const problem = options.preset !== undefined && options.runtime === "bun" ? bunProblem() : undefined;
  if (problem) throw new Error(problem);
  scaffold(options);
}

function installPackages(options: NewOptions): boolean {
  const tool = options.runtime === "bun" ? "bun" : "pnpm";
  log.step(`${tool} install`);
  const { status } = spawnSync(tool, ["install"], { cwd: resolve(options.dir), stdio: "inherit" });
  if (status === 0) {
    if (specIsStale(options)) regenerate(resolve(options.dir));
    if (applyStyle(resolve(options.dir), options)) return true;
  }
  if (options.preset === undefined) {
    log.warn(`${tool} install did not finish. The app is there, so you can run it again.`);
    return false;
  }
  log.warn(`The style did not go on. To try again, delete ${options.dir} and run this:\n${asCommand(options)}`);
  return false;
}

const USAGE = [
  "Usage:",
  "  defect new                                            asks what you want, step by step",
  "  defect new [--name NAME] [--dir DIR] [--web tanstack|next|none] [--runtime bun|node]",
  "             [--with FEATURE,...] [--without FEATURE,...] [--multi-tenant] [--yes]",
  "             [--web-only]                              a web app with no server, database or sign-in",
  ...(offeredPacks.length > 1
    ? [`             [--style ${offeredPacks.map((pack) => pack.name).join("|")}]            a look for the web app`]
    : []),
  "             [--preset CODE]                           a look from https://ui.shadcn.com/create",
  "  defect add FEATURE [--web tanstack|next] [--dir DIR]   add a feature to an app",
  "  defect remove FEATURE [--dir DIR]                     remove a feature and its code",
  "  defect features [--dir DIR]                           list features, and which the app has",
  "  defect update [--from COMMIT] [--dir DIR]             bring an app up to date with Defect, keeping its changes",
  "  defect lock [--dir DIR]   record the current checks/ files as the locked ones",
  "  defect --help                                         show this, and do nothing else",
  "",
  "`new` asks for what the flags leave out. With --yes, or with --name, --web and --runtime, it asks nothing.",
  "To run it from any folder, without a copy of its repository:",
  `  ${COMMAND} new`,
  "",
  "The runtime, --multi-tenant and --web-only are fixed when the app is made. Features can be added or removed later.",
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
  if (!name || name.startsWith("--")) throw new Error(`Name the feature: defect ${add ? "add" : "remove"} FEATURE`);
  const app = resolve(readFlag(args, "--dir") ?? ".");
  const template = readFlag(args, "--web");
  if (template !== undefined && template !== "tanstack" && template !== "next") {
    throw new Error("--web must be tanstack or next");
  }
  if (add) {
    refuseUnfit(readManifest(app), name);
    requireCurrent(app);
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
  refuseOldApp(app);
  const manifest = existsSync(join(app, MANIFEST)) ? readManifest(app) : undefined;
  const installed = manifest?.features ?? {};
  const width = Math.max(...features.map((feature) => feature.name.length));
  for (const feature of features) {
    const mark = feature.name in installed ? "*" : " ";
    const needs = feature.requires ? ` (requires ${feature.requires.join(" and ")})` : "";
    console.log(`${mark} ${feature.name.padEnd(width)} ${feature.summary}${needs}`);
  }
  if (manifest?.webOnly)
    console.log("\nThis app was made with --web-only. The others need a server, so it cannot have them.");
}

async function main(): Promise<void> {
  const given = process.argv.slice(2);
  if (given.length === 0 || asksForHelp(given)) {
    console.log(USAGE);
    return;
  }
  const args = checkArgs(given);
  if (args[0] === "lock") {
    const dir = resolve(readFlag(args, "--dir") ?? ".");
    refuseOldApp(dir);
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
  if (args[0] === "update") {
    await update(resolve(readFlag(args, "--dir") ?? "."), readFlag(args, "--from"));
    return;
  }
  await newApp(args.slice(1));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
