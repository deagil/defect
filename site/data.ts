import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as shadcn from "shadcn/preset";
import { specIsStale, usualFeatures } from "../cli/src/ask.js";
import { features } from "../cli/src/features/index.js";
import { packsFor } from "../cli/src/packs.js";
import { COMMAND } from "../cli/src/place.js";
import { STARTING_PRESET } from "../cli/src/style.js";

const css = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8");

/** Tailwind's colours by these names, at one shade. */
function shades(names: readonly string[], shade: number): Record<string, string> {
  const colour = (name: string): string => {
    const found = new RegExp(`--color-${name}-${shade}: ([^;]+);`).exec(css)?.[1];
    if (!found) throw new Error(`Tailwind has no ${name}-${shade}`);
    return found;
  };
  return Object.fromEntries(names.map((name) => [name, colour(name)]));
}

const greys: readonly string[] = shadcn.PRESET_BASE_COLORS;
const starting = shadcn.decodePreset(STARTING_PRESET);
if (!starting) throw new Error(`shadcn does not know ${STARTING_PRESET}`);

/** Whether an app with only this feature switched needs its generated files written again. */
function regenerates(name: string, multiTenant: boolean): boolean {
  const switched = usualFeatures.includes(name)
    ? usualFeatures.filter((each) => each !== name)
    : [...usualFeatures, name];
  return specIsStale({ name: "app", dir: "app", web: "none", runtime: "bun", multiTenant, features: switched });
}

/**
 * shadcn's styles by how they feel, because their names say nothing about it. The words are for what the style does to
 * the components, and agree with shadcn's own descriptions of them. `roomy`, `dense` and `tiny` are one feel with less
 * and less space: controls of 36, 32 and 28 pixels.
 */
const feels = [
  { name: "rounded", title: "Rounded", note: "Soft, with shadows", styles: { roomy: "luma", dense: "rhea" } },
  {
    name: "classic",
    title: "Classic",
    note: "Clean and familiar",
    styles: { roomy: "vega", dense: "nova", tiny: "mira" },
  },
  { name: "techy", title: "Techy", note: "Square, monospaced", styles: { dense: "lyra" } },
  { name: "formal", title: "Formal", note: "Like a magazine", styles: { roomy: "sera" } },
];
/** Too close to "Rounded, roomy" to tell apart by a word. `--preset maia` still works. */
const leftOut = ["maia"];
const placed = [...leftOut, ...feels.flatMap(({ styles }) => Object.values(styles))];
const unplaced = shadcn.PRESET_STYLES.filter((style) => !placed.includes(style));
if (unplaced.length > 0) throw new Error(`Give shadcn's new styles a place in site/data.ts: ${unplaced.join(", ")}`);

/** Everything the page shows that Defect or shadcn decides, so that a change there reaches the page by itself. */
export const data = {
  product: "Defect",
  command: COMMAND,
  features: features
    .filter((feature) => feature.name !== "web")
    .map(({ name, title, summary, onByDefault, template, requires = [] }) => ({
      name,
      title,
      summary,
      onByDefault,
      requires: requires.filter((each) => each !== "web"),
      // Null works with every web app, and with none.
      template: template ?? null,
      regenerates: { one: regenerates(name, false), many: regenerates(name, true) },
    })),
  // GitHub builds the public page. Built on your own computer, it has every pack.
  packs: packsFor(!process.env.CI).map(({ name, title, summary }) => ({ name, title, summary })),
  startingPreset: STARTING_PRESET,
  starting: { ...starting, theme: greys.includes(starting.theme) ? ("grey" as const) : starting.theme },
  feels,
  fonts: shadcn.PRESET_FONTS,
  radii: shadcn.PRESET_RADII,
  // shadcn's package lists this one too, but its site refuses it, so the command would fail.
  greys: greys.filter((name) => name !== "gray"),
  icons: shadcn.PRESET_ICON_LIBRARIES,
  menus: shadcn.PRESET_MENU_COLORS,
  colours: shades(
    shadcn.PRESET_THEMES.filter((name) => !greys.includes(name)),
    600,
  ),
  dark: shades(greys, 800),
};
