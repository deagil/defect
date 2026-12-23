// Makes site/dist: the home page, and in create/ the page that builds a `defect new` command: pnpm site
// They are files with no server behind them, and work at any address.
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { data } from "./data.js";

const here = import.meta.dirname;
const bundle = await build({
  entryPoints: [join(here, "command.ts")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "defect",
  target: "es2022",
});
// Neither may end the page's script early.
const inScript = (text: string): string => text.replaceAll("</", "<\\/");
const script = inScript(bundle.outputFiles[0]?.text ?? "");
const create = readFileSync(join(here, "create.html"), "utf8")
  .replace("/* command.ts */", () => script)
  .replace("/* data.ts */ null", () => inScript(JSON.stringify(data)));

/** Where the site is. Only link previews need it, because they take no relative address. */
const address = "https://deagil.github.io/defect";
const core = join(here, "../backends/effect/src/core");
const files = readdirSync(core, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts"));
const lines = files.reduce((sum, name) => sum + readFileSync(join(core, name), "utf8").split("\n").length - 1, 0);
const facts: Record<string, string> = {
  address,
  command: data.command,
  files: String(files.length),
  lines: lines.toLocaleString("en-GB"),
};
const home = readFileSync(join(here, "home.html"), "utf8").replaceAll(/\{\{(\w+)\}\}/g, (_, name: string) => {
  const fact = facts[name];
  if (fact === undefined) throw new Error(`home.html asks for ${name}, which build.ts does not have`);
  return fact;
});
// The list of extras is written by hand, in plain words.
const listed = [...home.matchAll(/--with (\w+)/g)].map(([, name]) => name);
const extras = data.features.filter((feature) => !feature.onByDefault).map((feature) => feature.name);
if (listed.length !== extras.length || extras.some((name) => !listed.includes(name))) {
  throw new Error(`home.html lists the extras ${listed.join(", ")}, and Defect has ${extras.join(", ")}`);
}

const dist = join(here, "dist");
mkdirSync(join(dist, "create"), { recursive: true });
cpSync(join(here, "public"), dist, { recursive: true });
writeFileSync(join(dist, "index.html"), home);
writeFileSync(join(dist, "create/index.html"), create);
console.log("made site/dist, with the home page and create/");
