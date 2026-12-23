import { agentTools, createAgent } from "@ui-sdk/react/agent";
import { createHistory } from "@ui-sdk/react/history";
import { elementOf } from "@ui-sdk/react/observe";
import { findCommand, listCommandsForAgent, runCommand } from "@/shell/commands";
import type { Call, PageTool } from "./protocol";
import { show, type Stop } from "./point";
import { askPerson } from "./question";
import { listSpots, toShow } from "./spots";

/**
 * What the assistant can do, and who has to agree. It reads freely and fills things in, which can be
 * undone. It asks before it presses a button that is marked `data-agent-confirm` or submits a form, or
 * runs a command with `confirm`. The app's actions run on the server, which asks before those that write.
 */

const LONGEST_READ = 20_000;

const text = (description: string) => ({ type: "string", description });

type Described = Omit<PageTool, "__toolSide">;

const ownTools: Described[] = [
  {
    name: "read_page",
    description: "The text of the page that is open, as the person sees it. For what can be worked, use snapshot.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_commands",
    description: "What the app can be told to do from the page that is open, with the values each command takes.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "run_command",
    description: "Runs one command from list_commands, such as ui.navigate with { to: '/settings' }.",
    inputSchema: {
      type: "object",
      properties: {
        name: text("The command's name"),
        values: { type: "object", additionalProperties: { type: "string" } },
      },
      required: ["name"],
    },
  },
  {
    name: "show_on_page",
    description:
      "Points at parts of the page, each with a short note, and waits until the person has seen them. Use it when they ask where something is, or how a page works. Several stops are a tour. Take each ref from snapshot. Links, cards, tables and headings are listed there with refs such as s1, which only this tool takes.",
    inputSchema: {
      type: "object",
      properties: {
        stops: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: { ref: text("What to point at"), title: text("A few words"), text: text("One sentence") },
            required: ["ref", "title", "text"],
          },
        },
      },
      required: ["stops"],
    },
  },
];

/** Described here and to the server, but run by `runCall`: TanStack AI would run them on every device at once. */
export const pageTools: PageTool[] = [...agentTools, ...ownTools].map(({ name, description, inputSchema }) => ({
  __toolSide: "client",
  name,
  description,
  inputSchema,
}));

const submits = (element: Element | null | undefined): boolean =>
  element instanceof HTMLButtonElement && element.type === "submit" && element.form !== null;

const agent = createAgent({
  allow: ({ ref, action, label, confirm }, { signal }) => {
    if (confirm !== undefined) return askPerson(confirm, signal);
    if (action === "press" && submits(elementOf(ref))) return askPerson(`Press “${label ?? "Submit"}”`, signal);
    return true;
  },
});

/** Every value on the page that changes, so that the assistant's own changes can be taken back. */
export const history = createHistory(agent);

function readPage(): string {
  const parts = [...document.querySelectorAll<HTMLElement>("main, aside:not([data-agent-hidden])")];
  const read = parts.map((part) => {
    const hidden = [...part.querySelectorAll<HTMLElement>("[data-agent-hidden], [data-agent-secret]")];
    return hidden.reduce(
      (all, each) => (each.innerText === "" ? all : all.replace(each.innerText, "")),
      part.innerText,
    );
  });
  return `${document.title}\n\n${read.join("\n\n")}`.slice(0, LONGEST_READ);
}

/** Shows the person where the assistant did something. */
function pointAt(ref: string): void {
  const element = elementOf(ref);
  if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  element.scrollIntoView({ block: "nearest" });
  const ring = { outline: "2px solid var(--ring)", outlineOffset: "2px" };
  element.animate([ring, { ...ring, outlineColor: "transparent" }], { duration: 1600, easing: "ease-in" });
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** What a step is called while it runs, and once it has. */
export type Label = { running: string; done: string };

const working: Label = { running: "Working on the page", done: "Worked on the page" };

/** Steps on the page in a few words, such as "Filling in Email". */
function labelOfWork(input: unknown): Label {
  const steps: unknown[] = isObject(input) && Array.isArray(input.steps) ? input.steps : [];
  const [first] = steps;
  if (!isObject(first)) return working;
  const target = agent.snapshot().find((each) => each.ref === first.ref)?.label;
  // A step from before, on a page that is no longer open.
  if (target === undefined) return working;
  const what = steps.length > 1 ? `${target} and ${steps.length - 1} more` : target;
  if (first.action === "press") return { running: `Pressing ${what}`, done: `Pressed ${what}` };
  if (first.action === "setValue") return { running: `Filling in ${what}`, done: `Filled in ${what}` };
  return { running: `Using ${what}`, done: `Used ${what}` };
}

/** What a step looks like in the conversation. */
export function labelOf({ name, input, action }: Call): Label {
  if (action) return action.label ?? { running: `Running ${action.name}`, done: `Ran ${action.name}` };
  if (name === "act") return labelOfWork(input);
  if (name === "run_command") {
    const known = findCommand(String(isObject(input) ? input.name : ""));
    const title = known?.title ?? "Run a command";
    return known?.label ?? { running: title, done: title };
  }
  if (name === "show_on_page") return { running: "Showing you on the page", done: "Showed you on the page" };
  return { running: "Looking at the page", done: "Looked at the page" };
}

/** What a step is about, for its icon. */
export function areaOf({ name, action }: Call): string {
  if (action) return action.name.split(".")[0] ?? action.name;
  return name === "run_command" ? "command" : "page";
}

/** Whether the person should be able to see the page while this runs. */
export const worksPage = ({ name }: Call): boolean => ["act", "run_command", "show_on_page"].includes(name);

/** Something the model wants shown, if it is still on the page. */
function stopOf(given: unknown): Stop[] {
  if (!isObject(given)) return [];
  const element = toShow(String(given.ref));
  return element ? [{ element, title: String(given.title), text: String(given.text) }] : [];
}

export type Outcome = { ok: boolean; value: unknown };

async function command(input: Record<string, unknown>, signal: AbortSignal): Promise<Outcome> {
  const values = isObject(input.values) ? input.values : {};
  const outcome = await runCommand(String(input.name), values, "agent", (question) => askPerson(question, signal));
  return { ok: outcome.ok, value: outcome };
}

/** Does what the model asks. What goes wrong is told to the model, which can try something else. */
export async function runCall(call: Call, signal: AbortSignal): Promise<Outcome> {
  const input = isObject(call.input) ? call.input : {};
  if (call.name === "read_page") return { ok: true, value: readPage() };
  if (call.name === "list_commands") return { ok: true, value: listCommandsForAgent() };
  if (call.name === "run_command") return await command(input, signal);
  if (call.name === "snapshot") return { ok: true, value: [...agent.snapshot(), ...listSpots()] };
  // The bridge checks what it is given, and says what is wrong with it.
  if (call.name === "query") return { ok: true, value: await agent.query(input) };
  if (call.name === "act") {
    const steps = Array.isArray(input.steps) ? input.steps : [];
    const result = await agent.act({ ...input, steps }, { signal });
    for (const { ref } of result.steps) pointAt(ref);
    return { ok: result.ok, value: result };
  }
  if (call.name === "show_on_page") {
    const given = Array.isArray(input.stops) ? input.stops : [];
    const stops = given.flatMap(stopOf);
    if (stops.length === 0) return { ok: false, value: "None of that is on the page. Take a new snapshot" };
    const finished = await show(stops, signal);
    return { ok: true, value: { shown: stops.length, missing: given.length - stops.length, finished } };
  }
  return { ok: false, value: `There is no tool ${call.name}` };
}
