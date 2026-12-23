import { existsSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { cancel, confirm, group, intro, isCancel, multiselect, note, outro, select, text } from "@clack/prompts";
import { needsGenerate } from "./change-feature.js";
import { findFeature, optionalFeatures, withRequired, worksWith } from "./features/index.js";
import { COMMAND, INSIDE_DEFECT, isInDefect, usualPlace } from "./place.js";
import type { NewOptions, Runtime, Web } from "./index.js";
import { offeredPacks, type Style } from "./packs.js";

/** What the flags already said. The rest is asked. */
export type Given = {
  name?: string | undefined;
  dir?: string | undefined;
  web?: Web | undefined;
  runtime?: Runtime | undefined;
  features?: string[] | undefined;
  multiTenant?: boolean | undefined;
  webOnly?: boolean | undefined;
  preset?: string;
  style?: Style | undefined;
};
/** Where to ask. The terminal, except in tests. */
export type Terminal = { input?: Readable; output?: Writable };

export const usualFeatures: string[] = optionalFeatures()
  .filter((each) => each.onByDefault)
  .map((each) => each.name);

/** The style pack as an option of a new app. shadcn's look is what the template has, so it is left out. */
export const styleOption = (style: Style | undefined): { style?: Style } =>
  style === undefined || style === "shadcn" ? {} : { style };

/** What is wrong with a name, if anything. It becomes a package name and usually a folder. */
export function nameProblem(name: string): string | undefined {
  if (/^[a-z0-9][a-z0-9-]*$/.test(name)) return undefined;
  return "Use only lowercase letters, digits and hyphens, and start with a letter or a digit";
}

/** The command that makes the same app without asking, to keep or to give to someone. */
export function asCommand(options: NewOptions): string {
  const added = options.features.filter((name) => !usualFeatures.includes(name));
  const left = options.webOnly ? [] : usualFeatures.filter((name) => !options.features.includes(name));
  return [
    `${COMMAND} new --name ${options.name}`,
    options.dir === usualPlace(options.name) ? "" : `--dir ${JSON.stringify(options.dir)}`,
    `--web ${options.web} --runtime ${options.runtime}`,
    added.length > 0 ? `--with ${added.join(",")}` : "",
    left.length > 0 ? `--without ${left.join(",")}` : "",
    options.webOnly ? "--web-only" : "",
    options.multiTenant ? "--multi-tenant" : "",
    options.style === undefined ? "" : `--style ${options.style}`,
    options.preset === undefined ? "" : `--preset ${options.preset}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What an app is made of. */
type Kind = "both" | "web" | "server";

/** The kinds of app that go with what the flags already said. */
function kindChoices(given: Given): { value: Kind; label: string; hint: string }[] {
  if (given.webOnly) return [{ value: "web", label: "Just a web app", hint: "" }];
  if (given.web !== undefined) {
    return [{ value: given.web === "none" ? "server" : "both", label: "", hint: "" }];
  }
  const chosen = (given.features ?? []).map(findFeature);
  const all: { value: Kind; label: string; hint: string; fits: boolean }[] = [
    { value: "both", label: "A web app with a server", hint: "sign-in, a database and an API", fits: true },
    {
      value: "web",
      label: "Just a web app",
      hint: "no server, sign-in or database, and no Docker. This cannot be changed later",
      // Both are about the server.
      fits: given.features === undefined && given.multiTenant === undefined,
    },
    {
      value: "server",
      label: "Just a server",
      hint: "for an API or MCP",
      // A style is for a web app.
      fits:
        given.preset === undefined &&
        given.style === undefined &&
        chosen.every((feature) => worksWith(feature, "none")),
    },
  ];
  return all.filter(({ fits }) => fits);
}

/** The web apps that go with what the flags already said. */
function webChoices(given: Given): { value: Web; label: string }[] {
  const chosen = (given.features ?? []).map(findFeature);
  const all: { value: Web; label: string }[] = [
    { value: "tanstack", label: "TanStack Start" },
    { value: "next", label: "Next.js" },
  ];
  return all.filter(({ value }) => chosen.every((feature) => worksWith(feature, value)));
}

/** What a feature is, and what comes with it. */
function hintFor(summary: string, requires: string[]): string {
  const others = requires.filter((name) => name !== "web");
  return others.length > 0 ? `${summary}. Also adds ${others.join(" and ")}` : summary;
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
): Promise<{ options: NewOptions; install: boolean } | null> {
  const place = given.dir ?? (given.name === undefined ? undefined : usualPlace(given.name));
  if (place !== undefined && isInDefect(place)) throw new Error(INSIDE_DEFECT);
  if (place !== undefined && existsSync(place)) throw new Error(`${place} already exists`);
  intro("defect: a new app", terminal);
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
        kind: () => {
          const options = kindChoices(given);
          const [first] = options;
          return first && options.length === 1
            ? known(first.value)
            : select<Kind>({ ...terminal, message: "What are you making?", options });
        },
        web: ({ results: { kind } }: { results: { kind?: Kind } }) => {
          if (kind === "server") return known<Web>("none");
          return given.web === undefined
            ? select<Web>({
                ...terminal,
                message: "Which web framework?",
                options: webChoices(given),
              })
            : known(given.web);
        },
        // A preset is a look of shadcn's, and without a web app there is nothing to style.
        style: ({ results: { web } }: { results: { web?: Web } }) =>
          given.style === undefined && given.preset === undefined && web !== "none" && offeredPacks.length > 1
            ? select<Style>({
                ...terminal,
                message: "Which look?",
                options: offeredPacks.map(({ name, title, summary }) => ({ value: name, label: title, hint: summary })),
              })
            : known(given.style ?? "shadcn"),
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
        // The last two are about the server.
        multiTenant: ({ results: { kind } }: { results: { kind?: Kind } }) =>
          given.multiTenant === undefined && kind !== "web"
            ? select<boolean>({
                ...terminal,
                message: "Who is it for? This cannot be changed later.",
                options: [
                  { value: false, label: "One group of people", hint: "everyone shares the same data" },
                  { value: true, label: "Many organisations", hint: "each sees only its own data" },
                ],
              })
            : known(given.multiTenant ?? false),
        features: ({ results: { kind, web = "none" } }: { results: { kind?: Kind; web?: Web } }) =>
          given.features === undefined && kind !== "web"
            ? multiselect<string>({
                ...terminal,
                message: "What should it have? Space to switch, enter to go on. You can add or remove these later.",
                options: optionalFeatures()
                  .filter((feature) => worksWith(feature, web))
                  .map(({ name, title, summary, requires = [] }) => ({
                    value: name,
                    label: title,
                    hint: hintFor(summary, requires),
                  })),
                initialValues: usualFeatures,
                required: false,
              })
            : known(given.features ?? []),
      },
      { onCancel: stop },
    );
    const tool = answers.runtime === "bun" ? "bun" : "pnpm";
    // A style needs them.
    const install =
      given.preset !== undefined ||
      (await confirm({ ...terminal, message: `Install its packages now, with ${tool}?` }));
    if (isCancel(install)) stop();
    const chosen = withRequired(answers.features).filter((name) => name !== "web");
    const dir = given.dir ?? usualPlace(answers.name);
    const { style, kind, ...others } = answers;
    return {
      options: {
        ...others,
        features: chosen,
        dir,
        ...(kind === "web" ? { webOnly: true } : {}),
        ...(given.preset === undefined ? {} : { preset: given.preset }),
        ...styleOption(style),
      },
      install,
    };
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    cancel("Stopped. Nothing was made.", terminal);
    return null;
  }
}

/** Whether a new app has to write its own generated/, because its actions are not the usual ones. */
export function specIsStale({
  name,
  dir,
  runtime,
  webOnly,
  multiTenant = false,
  features: chosen,
}: NewOptions): boolean {
  if (webOnly) return false;
  return needsGenerate({ app: dir, manifest: { name, runtime, multiTenant, features: {} }, options: {} }, chosen);
}

/** The last thing on the screen: what to run next, and how to make the same app again. */
export function finish(options: NewOptions, installed: boolean, terminal: Terminal = {}): void {
  const tool = options.runtime === "bun" ? "bun" : "pnpm";
  const docs = options.features.includes("docs") ? "/docs" : undefined;
  const page = options.web === "none" ? docs : "";
  const steps = [
    ...(options.webOnly ? [] : ["Open Docker, which runs the database"]),
    `cd ${options.dir}`,
    ...(installed ? [] : [`${tool} install`, ...(specIsStale(options) ? [`${tool} spec:generate`] : [])]),
    `${tool} dev`,
    ...(page === undefined ? [] : [`Open http://localhost:3000${page}`]),
  ];
  note(steps.map((step, index) => `${index + 1}. ${step}`).join("\n"), "Next", terminal);
  outro(`The same app again: ${asCommand(options)}`, terminal);
}
