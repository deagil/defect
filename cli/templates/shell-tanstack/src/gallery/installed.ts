import type { ComponentType } from "react";

/** What an examples file may export: its `about` line, and one component for each example. */
type ExamplesFile = Record<string, string | ComponentType>;

const files = import.meta.glob<string>("/src/components/ui/*.tsx", { eager: true, query: "?raw", import: "default" });
const examples = import.meta.glob<ExamplesFile>("/src/gallery/examples/*.tsx", { eager: true });
const sources = import.meta.glob<string>("/src/gallery/examples/*.tsx", {
  eager: true,
  query: "?raw",
  import: "default",
});

export type Example = { title: string; note?: string; code: string; Preview: ComponentType };
export type Installed = {
  /** The file's name, which is also what `shadcn add` calls it. */
  name: string;
  title: string;
  about?: string;
  /** What the file exports, such as `Card` and `CardHeader`. */
  parts: string[];
  source: string;
  /** In the order they are written. The first one stands for the component in the list. */
  examples: Example[];
};

const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();

/** An exported function from its first line to its last, with the comment above it. */
const EXAMPLE = /(?:^\/\*\* ((?:(?!\*\/)[^])*?) \*\/\n)?^(export function (\w+)\([^]*?^\})$/gm;

const examplesOf = (module: ExamplesFile, source: string): Example[] =>
  [...source.matchAll(EXAMPLE)].flatMap(([, note, code = "", name = ""]) => {
    const Preview = module[name];
    if (Preview === undefined || typeof Preview === "string") return [];
    const title = sentence(name.replace(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, " "));
    return [{ title, code: code.replace(/^export /, ""), Preview, ...(note === undefined ? {} : { note }) }];
  });

/** Everything in src/components/ui, with the examples there are of it in src/gallery/examples. */
export const installed: Installed[] = Object.entries(files)
  .map(([path, source]) => {
    const file = path.slice(path.lastIndexOf("/") + 1);
    const name = file.replace(".tsx", "");
    const examplesPath = `/src/gallery/examples/${file}`;
    const module = examples[examplesPath] ?? {};
    const list = /^export \{([^}]*)\}/m.exec(source)?.[1] ?? "";
    return {
      name,
      title: sentence(name.replaceAll("-", " ")),
      ...(typeof module.about === "string" ? { about: module.about } : {}),
      parts: list.split(",").flatMap((part) => part.trim().replace(/^type /, "") || []),
      source,
      examples: examplesOf(module, sources[examplesPath] ?? ""),
    };
  })
  .toSorted((a, b) => a.name.localeCompare(b.name));

type Parts = Pick<Installed, "name" | "title" | "about" | "examples">;
const chat = import.meta.glob<ExamplesFile>("/src/assistant/gallery/*.tsx", { eager: true });
const chatSources = import.meta.glob<string>("/src/assistant/gallery/*.tsx", {
  eager: true,
  query: "?raw",
  import: "default",
});
/** The whole before its parts. A file that is not named here comes after them. */
const order = ["conversation", "messages", "steps", "questions", "cards", "avatar", "pointing", "composer"];
const placeOf = ({ name }: Parts): number => (order.includes(name) ? order.indexOf(name) : order.length);

/** The parts of the assistant, or none in an app without it. */
export const assistantParts: Parts[] = Object.entries(chat)
  .map(([path, module]) => {
    const name = path.slice(path.lastIndexOf("/") + 1).replace(".tsx", "");
    return {
      name,
      title: sentence(name),
      ...(typeof module.about === "string" ? { about: module.about } : {}),
      examples: examplesOf(module, chatSources[path] ?? ""),
    };
  })
  .toSorted((a, b) => placeOf(a) - placeOf(b));
