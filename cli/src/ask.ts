import { existsSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { cancel, confirm, group, intro, isCancel, multiselect, note, outro, select, text } from "@clack/prompts";
import { findPostgres, type LocalPostgres } from "./database.js";
import { type Feature, features } from "./features.js";
import { COMMAND, INSIDE_DSTACK, isInDstack, usualPlace } from "./place.js";
import type { NewOptions, Runtime, Web } from "./index.js";

/** What the flags already said. The rest is asked. */
export type Given = {
  name?: string | undefined;
  dir?: string | undefined;
  web?: Web | undefined;
  runtime?: Runtime | undefined;
  features?: string[] | undefined;
  multiTenant?: boolean | undefined;
};
/** Where to ask. The terminal, except in tests. */
export type Terminal = { input?: Readable; output?: Writable };

/** What to do about the app's database: what was found, and whether to make one there. */
export type Database = { found: LocalPostgres["kind"]; create: boolean };
export type Answers = { options: NewOptions; install: boolean; database: Database };

/** Every feature but the web app, which has a question of its own. */
export const serverFeatures: Feature[] = features.filter((feature) => feature.name !== "web");
export const usualFeatures: string[] = serverFeatures.filter((each) => each.onByDefault).map((each) => each.name);

/** What is wrong with a name, if anything. It becomes a package name and usually a folder. */
export function nameProblem(name: string): string | undefined {
  if (/^[a-z0-9][a-z0-9-]*$/.test(name)) return undefined;
  return "Use only lowercase letters, digits and hyphens, and start with a letter or a digit";
}

/** The command that makes the same app without asking, to keep or to give to someone. */
export function asCommand(options: NewOptions): string {
  const added = options.features.filter((name) => !usualFeatures.includes(name));
  const left = usualFeatures.filter((name) => !options.features.includes(name));
  return [
    `${COMMAND} new --name ${options.name}`,
    options.dir === usualPlace(options.name) ? "" : `--dir ${JSON.stringify(options.dir)}`,
    `--web ${options.web} --runtime ${options.runtime}`,
    added.length > 0 ? `--with ${added.join(",")}` : "",
    left.length > 0 ? `--without ${left.join(",")}` : "",
    options.multiTenant ? "--multi-tenant" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** An answer a flag already gave, in the place of the question. */
const known = <T>(value: T): Promise<T> => Promise.resolve(value);

/** Thrown to leave the questions, because the group would otherwise go on to the next one. */
class Stopped extends Error {}

function stop(): never {
  throw new Stopped();
}

/** Asks for whatever the flags left out. Null if the person stopped halfway, before anything was made. */
export async function ask(
  given: Given,
  terminal: Terminal = {},
  find: (name: string) => Promise<LocalPostgres> = findPostgres,
): Promise<Answers | null> {
  const place = given.dir ?? (given.name === undefined ? undefined : usualPlace(given.name));
  if (place !== undefined && isInDstack(place)) throw new Error(INSIDE_DSTACK);
  if (place !== undefined && existsSync(place)) throw new Error(`${place} already exists`);
  intro("dstack: a new app", terminal);
  try {
    const answers = await group(
      {
        name: () =>
          given.name === undefined
            ? text({
                ...terminal,
                message: "What is it called?",
                placeholder: "my-app",
                defaultValue: "my-app",
                validate: (value) => {
                  const name = value || "my-app";
                  const taken = given.dir === undefined && existsSync(usualPlace(name));
                  return nameProblem(name) ?? (taken ? `${usualPlace(name)} already exists` : undefined);
                },
              })
            : known(given.name),
        web: () =>
          given.web === undefined
            ? select<Web>({
                ...terminal,
                message: "Which web app?",
                options: [
                  { value: "tanstack", label: "TanStack Start" },
                  { value: "next", label: "Next.js" },
                  { value: "none", label: "None", hint: "only the server, for an API or MCP" },
                ],
              })
            : known(given.web),
        runtime: () =>
          given.runtime === undefined
            ? select<Runtime>({
                ...terminal,
                message: "What runs it? This cannot be changed later.",
                options: [
                  { value: "bun", label: "Bun" },
                  { value: "node", label: "Node", hint: "with pnpm" },
                ],
              })
            : known(given.runtime),
        multiTenant: () =>
          given.multiTenant === undefined
            ? select<boolean>({
                ...terminal,
                message: "Who is it for? This cannot be changed later.",
                options: [
                  { value: false, label: "One group of people", hint: "everyone shares the same data" },
                  { value: true, label: "Many organisations", hint: "each sees only its own data" },
                ],
              })
            : known(given.multiTenant),
        features: () =>
          given.features === undefined
            ? multiselect<string>({
                ...terminal,
                message: "What should it have? Space to switch, enter to go on. You can add or remove these later.",
                options: serverFeatures.map(({ name, title, summary }) => ({
                  value: name,
                  label: title,
                  hint: summary,
                })),
                initialValues: usualFeatures,
                required: false,
              })
            : known(given.features),
      },
      { onCancel: stop },
    );
    const found = await find(answers.name);
    const use =
      found.kind === "ready" &&
      (await confirm({
        ...terminal,
        message: found.taken
          ? `Your Postgres already has a database called ${answers.name}. Use it?`
          : `Found Postgres on this machine. Make a database called ${answers.name} in it?`,
        initialValue: !found.taken,
      }));
    if (isCancel(use)) stop();
    const tool = answers.runtime === "bun" ? "bun" : "pnpm";
    const install = await confirm({ ...terminal, message: `Install its packages now, with ${tool}?` });
    if (isCancel(install)) stop();
    const databaseUrl = found.kind === "ready" && use ? { databaseUrl: found.url } : {};
    return {
      options: { ...answers, dir: given.dir ?? usualPlace(answers.name), ...databaseUrl },
      install,
      database: { found: found.kind, create: found.kind === "ready" && use && !found.taken },
    };
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    cancel("Stopped. Nothing was made.", terminal);
    return null;
  }
}

/** What is left to do about the database, if anything. */
function databaseStep(options: NewOptions, found: LocalPostgres["kind"]): string[] {
  if (options.databaseUrl !== undefined) return [];
  if (found === "none") return ["Start Postgres: docker compose up -d --wait"];
  return ["Set DATABASE_URL in .env to a database of your own"];
}

/** The last thing on the screen: what to run next, and how to make the same app again. */
export function finish(
  options: NewOptions,
  done: { installed: boolean; found: LocalPostgres["kind"] },
  terminal: Terminal = {},
): void {
  const tool = options.runtime === "bun" ? "bun" : "pnpm";
  const docs = options.features.includes("docs") ? "/docs" : undefined;
  const page = options.web === "none" ? docs : "";
  const steps = [
    `cd ${options.dir}`,
    ...(done.installed ? [] : [`${tool} install`]),
    ...databaseStep(options, done.found),
    `${tool} run dev`,
    ...(page === undefined ? [] : [`Open http://localhost:3000${page}`]),
  ];
  note(steps.map((step, index) => `${index + 1}. ${step}`).join("\n"), "Next", terminal);
  outro(`The same app again: ${asCommand(options)}`, terminal);
}
