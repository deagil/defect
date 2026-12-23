// Makes site/dist/index.html, the page that builds a `defect new` command: pnpm site
// It is one file with no server behind it, and works at any address.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const page = readFileSync(join(here, "index.html"), "utf8")
  .replace("/* command.ts */", () => script)
  .replace("/* data.ts */ null", () => inScript(JSON.stringify(data)));
mkdirSync(join(here, "dist"), { recursive: true });
writeFileSync(join(here, "dist/index.html"), page);
console.log("made site/dist/index.html");
