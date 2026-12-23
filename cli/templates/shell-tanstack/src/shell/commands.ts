import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "@/components/ui/toast";

/**
 * Everything the app can be told to do, by name. A click, a search and an agent all run the same
 * command, so what a person can do an agent can do too, and each run is listed under Settings,
 * Commands. Commands only steer the app: what someone may see and change is still up to the API.
 */

export type Field = {
  description: string;
  /** The only values it takes. */
  options?: () => readonly string[];
  optional?: true;
};
type Fields = Record<string, Field>;
type Values<F extends Fields> = {
  [K in keyof F as F[K] extends { optional: true } ? never : K]: string;
} & { [K in keyof F as F[K] extends { optional: true } ? K : never]?: string };

type Description = {
  /** Such as `members.invite`: what it is about, then what it does. */
  name: string;
  /** What a person reads in search. */
  title: string;
  /** What a person reads while the assistant runs it, and after. Without it, the title. */
  label?: { running: string; done: string };
  /** What an agent reads, to know when to use it. */
  description: string;
  /** The question for the person before an agent runs it, such as "Delete the project?". Give it to anything that is hard to undo. */
  confirm?: string;
};

export type Command = Description & {
  fields: Fields;
  /** Checks the values, then does it. */
  start: (values: Record<string, unknown>) => unknown;
};

/** What is wrong with the values, if anything. */
function problemWith(fields: Fields, values: Record<string, unknown>): string | undefined {
  const unknown = Object.keys(values).find((name) => !(name in fields));
  if (unknown !== undefined) return `It takes no "${unknown}"`;
  for (const [name, field] of Object.entries(fields)) {
    const value = values[name];
    if (value === undefined && field.optional) continue;
    if (typeof value !== "string") return `"${name}" is needed, as text: ${field.description}`;
    const options = field.options?.();
    if (options && !options.includes(value)) return `"${name}" must be one of ${options.join(", ")}`;
  }
  return undefined;
}

const fits = <F extends Fields>(fields: F, values: Record<string, unknown>): values is Values<F> =>
  problemWith(fields, values) === undefined;

export function defineCommand<const F extends Fields>({
  fields,
  run,
  ...description
}: Description & { fields: F; run: (values: Values<F>) => unknown }): Command {
  return {
    ...description,
    fields,
    start: (values) => {
      if (!fits(fields, values)) throw new Error(problemWith(fields, values));
      return run(values);
    },
  };
}

// What is on the page now ----------------------------------------------------------------------

export type By = "person" | "agent";
export type Run = { id: number; name: string; by: By; at: Date; problem?: string };
export type Question = { text: string; answer: (yes: boolean) => void };
export type Outcome = { ok: true; value?: unknown } | { ok: false; message: string };

const KEPT_RUNS = 100;
const sources = new Set<() => Command[]>();
const listeners = new Set<() => void>();
let runs: Run[] = [];
let question: Question | undefined;
let version = 0;
let nextId = 1;

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const useVersion = (): number =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );

const listCommands = (): Command[] => [...sources].flatMap((source) => source());

/** The commands of the app and of the page that is open. */
export function useCommandList(): Command[] {
  useVersion();
  return listCommands();
}

/** What has been run since the page was loaded, newest first. */
export function useRuns(): Run[] {
  useVersion();
  return runs;
}

/** What an agent wants to do that a person has to agree to first. */
export function useQuestion(): Question | undefined {
  useVersion();
  return question;
}

/** Offers these commands for as long as the component is on the page. */
export function useCommands(commands: Command[]): void {
  const latest = useRef(commands);
  useEffect(() => {
    latest.current = commands;
  });
  const names = commands.map((command) => command.name).join(" ");
  useEffect(() => {
    const source = () => latest.current;
    sources.add(source);
    changed();
    return () => {
      sources.delete(source);
      changed();
    };
  }, [names]);
}

// Running --------------------------------------------------------------------------------------

/** Asks the person at the screen. One question at a time: a second one is refused. */
function ask(text: string): Promise<boolean> {
  if (question) return Promise.resolve(false);
  return new Promise((resolve) => {
    question = {
      text,
      answer: (yes) => {
        question = undefined;
        changed();
        resolve(yes);
      },
    };
    changed();
  });
}

type Asks = (question: string) => Promise<boolean>;

async function attempt(name: string, values: Record<string, unknown>, by: By, asks: Asks): Promise<Outcome> {
  const command = listCommands().find((each) => each.name === name);
  if (!command) return { ok: false, message: `There is no command ${name} on this page` };
  const problem = problemWith(command.fields, values);
  if (problem !== undefined) return { ok: false, message: problem };
  if (by === "agent" && command.confirm !== undefined && !(await asks(command.confirm))) {
    return { ok: false, message: "The person said no" };
  }
  try {
    return { ok: true, value: await command.start(values) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Runs a command and keeps a note of it. It never throws. A person sees what went wrong, and an agent
 * is told. `asks` is how an agent gets the person's yes, when the command needs it.
 */
export async function runCommand(
  name: string,
  values: Record<string, unknown> = {},
  by: By = "person",
  asks: Asks = ask,
): Promise<Outcome> {
  const outcome = await attempt(name, values, by, asks);
  const run = { id: nextId, name, by, at: new Date(), ...(outcome.ok ? {} : { problem: outcome.message }) };
  nextId += 1;
  runs = [run, ...runs].slice(0, KEPT_RUNS);
  changed();
  if (!outcome.ok && by === "person") toast.error(outcome.message);
  return outcome;
}

// For an agent in the browser ------------------------------------------------------------------

const listCommandsForAgent = () =>
  listCommands().map(({ name, description, confirm, fields }) => ({
    name,
    description,
    ...(confirm === undefined ? {} : { asksThePerson: confirm }),
    values: Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [
        key,
        { description: field.description, required: !field.optional, options: field.options?.() },
      ]),
    ),
  }));

// defect:feature assistant
/** The command of this name on the page that is open. */
export const findCommand = (name: string): Command | undefined => listCommands().find((each) => each.name === name);
export { listCommandsForAgent };
// defect:end assistant

type BrowserTool = {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: boolean };
  execute: (input: { name?: unknown; values?: unknown }) => unknown;
};

declare global {
  interface Document {
    /** WebMCP. Only some browsers have it. */
    modelContext?: { registerTool: (tool: BrowserTool, options: { signal: AbortSignal }) => Promise<void> };
  }
}

const isValues = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const tools: BrowserTool[] = [
  {
    name: "list_commands",
    description: "Lists what this app can be told to do on the page that is open, with the values each command takes.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute: listCommandsForAgent,
  },
  {
    name: "run_command",
    description:
      "Runs one command from list_commands, such as ui.navigate with { to: '/settings' }. Prefer it to pressing " +
      "buttons. Another page has other commands, so list them again after moving.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" }, values: { type: "object", additionalProperties: { type: "string" } } },
      required: ["name"],
    },
    annotations: { readOnlyHint: false },
    execute: ({ name, values }) => runCommand(String(name), isValues(values) ? values : {}, "agent"),
  },
];

/** Offers the commands to a browser's agent, next to the page's components. */
export function registerCommands(): () => void {
  const controller = new AbortController();
  for (const tool of tools) {
    void document.modelContext?.registerTool(tool, { signal: controller.signal }).catch((error: unknown) => {
      // The app works the same without it.
      console.warn(`The browser did not take ${tool.name}`, error);
    });
  }
  return () => controller.abort();
}
