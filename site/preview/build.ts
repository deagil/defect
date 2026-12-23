// Makes site/dist/preview/, a made-up app in the looks a new app can have: pnpm site:preview
// It takes the web app that `defect new` makes, with the server and the assistant replaced by app/stand/.
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { PRESET_STYLES } from "shadcn/preset";
import { usualFeatures } from "../../cli/src/ask.js";
import { editPackage, sorted } from "../../cli/src/package-json.js";
import { packsFor, type Style } from "../../cli/src/packs.js";
import { scaffold } from "../../cli/src/scaffold.js";
import { STARTING_PRESET } from "../../cli/src/style.js";
import { each, type Font, partOf, readFonts, readLooks } from "./looks.js";

const here = import.meta.dirname;
const out = join(here, "../dist/preview");
const work = join(tmpdir(), "defect-style-preview");
const execute = promisify(execFile);

/** Runs a program, and gives what it printed as the reason when it fails. */
async function run(command: string, args: string[], options: { cwd: string }): Promise<void> {
  try {
    await execute(command, args, options);
  } catch (error) {
    const printed = error instanceof Error && "stdout" in error ? String(error.stdout) : "";
    throw new Error(`${command} ${args.join(" ")} failed\n${printed}`, { cause: error });
  }
}

/** Where the web app of this name is. */
const webOf = (name: string): string => join(work, name, "apps/web");

function make(name: string, style?: Style): void {
  scaffold({
    name: "acme",
    dir: join(work, name),
    web: "tanstack",
    runtime: "node",
    multiTenant: true,
    features: [...new Set([...usualFeatures, "assistant"])],
    ...(style === undefined ? {} : { style }),
  });
  cpSync(join(here, "app"), join(webOf(name), "src/preview"), { recursive: true });
}

/** Changes a file, and stops if there was nothing to change, because the preview would then be wrong. */
function edit(path: string, changes: [from: string | RegExp, to: string][]): void {
  let text = readFileSync(path, "utf8");
  for (const [from, to] of changes) {
    const changed = text.replace(from, () => to);
    if (changed === text) throw new Error(`${path} has no ${String(from)}`);
    text = changed;
  }
  writeFileSync(path, text);
}

/** How see-through menus look, from the file where a new app has them. They are on by a setting here. */
function glassOf(web: string): string {
  const menu = readFileSync(join(web, "src/components/ui/dropdown-menu.tsx"), "utf8");
  const [, classes] = /"([^"]*\bbg-popover\/70\b[^"]*)"/.exec(menu) ?? [];
  const added = classes?.split(" ").filter((name) => /animate-none|^relative$|\/70$|^before:|^\*\*:/.test(name));
  if (!added?.length) throw new Error("The menus of a new app are not see-through any more");
  return added.map((name) => `menu-glass:${name}`).join(" ");
}

const isFile = (name: string): boolean => name.endsWith(".tsx");

/** The app in one of shadcn's styles, with a theme that load.ts fills in. */
async function restyle(name: string, glass: string): Promise<void> {
  const ui = join(webOf(name), "src/components/ui");
  await each(readdirSync(ui).filter(isFile), async (file) => {
    const text = await partOf(name, basename(file, ".tsx"));
    const marked = text.replaceAll("cn-menu-target", "menu-target").replaceAll("cn-menu-translucent", glass);
    writeFileSync(join(ui, file), marked);
  });
  edit(join(webOf(name), "src/styles.css"), [
    ['@import "@fontsource-variable/geist";\n', ""],
    ['--font-sans: "Geist Variable", sans-serif;', "--font-sans: var(--look-font);"],
    ["--font-heading: var(--font-sans);", "--font-heading: var(--look-heading);"],
    [
      "(&:is(.dark *))",
      '(&:is(.dark *, [data-menu~="inverted"] .menu-target, [data-menu~="inverted"] .menu-target *))',
    ],
  ]);
}

/** Every font in a stylesheet of its own, in Latin letters only. */
function copyFonts(fonts: Font[], web: string): void {
  mkdirSync(join(out, "fonts"), { recursive: true });
  for (const { name, package: from } of fonts) {
    const folder = join(web, "node_modules", from);
    const faces = readFileSync(join(folder, "index.css"), "utf8").match(/@font-face \{[^}]*\}/g) ?? [];
    const latin = faces.filter((face) => /-latin-(?:wght|standard|\d+)-normal\.woff2/.test(face));
    if (latin.length === 0) throw new Error(`${from} has no Latin letters`);
    const css = latin.join("\n").replaceAll(/url\(\.\/files\/([^)]+)\)/g, (_, file: string) => {
      cpSync(join(folder, "files", file), join(out, "fonts", file));
      return `url(${file})`;
    });
    writeFileSync(join(out, "fonts", `${name}.css`), css);
  }
}

async function bundle(name: string): Promise<void> {
  const web = webOf(name);
  const styles = readFileSync(join(web, "src/preview/preview.css"), "utf8");
  writeFileSync(join(web, "src/preview/style.css"), `@import "../styles.css";\n${styles}`);
  const vite = join(web, "node_modules/vite/bin/vite.js");
  await run(process.execPath, [vite, "build", "--config", "src/preview/vite.config.ts"], { cwd: web });
  cpSync(join(web, "preview-dist/app.js"), join(out, `${name}.js`));
  cpSync(join(web, "preview-dist/app.css"), join(out, `${name}.css`));
}

rmSync(work, { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// GitHub builds the public page, which has shadcn's own look only. See packsFor.
const own = packsFor(!process.env.CI).filter(({ name }) => name !== "shadcn");
const [looks, fonts] = await Promise.all([readLooks(), readFonts()]);
const [first, ...others] = PRESET_STYLES;
make(first);
const web = webOf(first);
editPackage(join(web, "package.json"), (pkg) => {
  const added = [
    ...fonts.map((font) => [font.package, "latest"]),
    ...own.flatMap((pack) => Object.entries(pack.packages ?? {})),
  ];
  pkg.dependencies = sorted({ ...Object.fromEntries(added), ...pkg.dependencies });
});
await run("pnpm", ["install", "--ignore-scripts"], { cwd: join(work, first) });
for (const style of others) make(style);
for (const { name } of own) make(name, name);
// All of them need the same packages.
for (const name of [...others, ...own.map((pack) => pack.name)]) {
  symlinkSync(join(web, "node_modules"), join(webOf(name), "node_modules"));
}
const glass = glassOf(web);
await each(PRESET_STYLES, (name) => restyle(name, glass), 2);
// The stand-ins have to go on fitting the app, which changes without them.
await run(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit"], { cwd: web });
const apps = [...PRESET_STYLES, ...own.map((pack) => pack.name)];
await each(apps, bundle, 4);
copyFonts(fonts, web);
const made = {
  starting: STARTING_PRESET,
  looks,
  fonts: Object.fromEntries(fonts.map(({ name, family }) => [name, family])),
  apps,
};
await build({
  entryPoints: [join(here, "app/load.ts")],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  define: { MADE: JSON.stringify(made) },
  outfile: join(out, "load.js"),
});
cpSync(join(here, "app/index.html"), join(out, "index.html"));
console.log(`made site/dist/preview, with ${apps.join(", ")}`);
