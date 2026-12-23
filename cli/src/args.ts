import { parseArgs } from "node:util";

type Flags = Record<string, "string" | "boolean">;

/** What each command takes. A flag that is missing here is refused, and not ignored. */
const COMMANDS: Record<string, { flags: Flags; words: number }> = {
  new: {
    flags: {
      name: "string",
      dir: "string",
      web: "string",
      runtime: "string",
      with: "string",
      without: "string",
      preset: "string",
      style: "string",
      "multi-tenant": "boolean",
      "web-only": "boolean",
      yes: "boolean",
      // Gone, but it has an error of its own that says why.
      backend: "string",
    },
    words: 0,
  },
  add: { flags: { web: "string", dir: "string" }, words: 1 },
  remove: { flags: { dir: "string" }, words: 1 },
  features: { flags: { dir: "string" }, words: 0 },
  update: { flags: { from: "string", dir: "string" }, words: 0 },
  lock: { flags: { dir: "string" }, words: 0 },
};

/** Whether the person asks how to use Defect, whatever else they typed. */
export const asksForHelp = (args: string[]): boolean =>
  args[0] === "help" || args.includes("--help") || args.includes("-h");

/**
 * Refuses what a command does not know, before it does anything. Returns the arguments with each
 * `--flag=value` as two, which is how the commands read them.
 */
export function checkArgs(args: string[]): string[] {
  const [name = "", ...rest] = args;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) throw new Error(`There is no command "${name}". See defect --help`);
  const options = Object.fromEntries(Object.entries(command.flags).map(([flag, type]) => [flag, { type }]));
  const { tokens } = parseArgs({ args: rest, options, strict: false, tokens: true });
  const words: string[] = [];
  const checked: string[] = [];
  for (const token of tokens) {
    if (token.kind === "positional") words.push(token.value);
    if (token.kind !== "option") continue;
    const type = Object.hasOwn(command.flags, token.name) ? command.flags[token.name] : undefined;
    if (!type) throw new Error(`defect ${name} has no ${token.rawName}. See defect --help`);
    if (type === "boolean" && token.value !== undefined) throw new Error(`${token.rawName} takes no value`);
    if (type === "string" && (token.value === undefined || (!token.inlineValue && token.value.startsWith("--")))) {
      throw new Error(`${token.rawName} needs a value. See defect --help`);
    }
    checked.push(token.rawName, ...(token.value === undefined ? [] : [token.value]));
  }
  const extra = words[command.words];
  if (extra !== undefined) {
    const hint = name === "new" ? `To name the app, use --name ${extra}` : "See defect --help";
    throw new Error(`defect ${name} does not take "${extra}". ${hint}`);
  }
  return [name, ...words, ...checked];
}
