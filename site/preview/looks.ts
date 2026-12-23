import {
  decodePreset,
  DEFAULT_PRESET_CONFIG,
  encodePreset,
  PRESET_BASE_COLORS,
  PRESET_FONTS,
  PRESET_RADII,
  PRESET_THEMES,
  type PresetConfig,
} from "shadcn/preset";
import { STARTING_PRESET } from "../../cli/src/style.js";
import { byMode, type Colours, coloursOf, type Looks, modes, type Values } from "./app/colours.js";

/**
 * What shadcn makes of each setting on its create page, asked of shadcn itself while the preview is made. The
 * command does the same with shadcn@latest, so a copy kept here would show what new apps no longer get.
 */

const SITE = "https://ui.shadcn.com";
const TRIES = 3;

/** shadcn answered that it does not make this. Its package lists some settings that its site refuses. */
class Refused extends Error {}

async function read(path: string): Promise<unknown> {
  for (let left = TRIES - 1; ; left -= 1) {
    try {
      // oxlint-disable-next-line no-restricted-globals -- A script of the repository, with a deadline and no key.
      const answer = await fetch(`${SITE}${path}`, { signal: AbortSignal.timeout(20_000) });
      if (answer.ok) return await answer.json();
      const What = answer.status === 400 ? Refused : Error;
      throw new What(`${path} gave ${answer.status}: ${(await answer.text()).slice(0, 200)}`);
    } catch (error) {
      if (left === 0 || error instanceof Refused) throw error;
    }
  }
}

/** Does it to each, a few at a time. */
export async function each<T, R>(values: readonly T[], run: (value: T) => Promise<R>, atOnce = 8): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < values.length; start += atOnce) {
    results.push(...(await Promise.all(values.slice(start, start + atOnce).map(run))));
  }
  return results;
}

/** What each name gives, without the names that shadcn refuses. */
async function byName<N extends string, T>(
  names: readonly N[],
  run: (name: N) => Promise<T>,
): Promise<Record<string, T>> {
  const found = await each(names, async (name): Promise<[string, T][]> => {
    try {
      return [[name, await run(name)]];
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      console.warn(`shadcn does not make ${name}, so the preview does not have it`);
      return [];
    }
  });
  return Object.fromEntries(found.flat());
}

// Parts ----------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** One value of an answer, by the names on the way to it. */
const at = (value: unknown, ...names: string[]): unknown =>
  names.reduce((inner, name) => (isRecord(inner) ? inner[name] : undefined), value);

function textAt(value: unknown, ...names: string[]): string {
  const found = at(value, ...names);
  if (typeof found !== "string") throw new Error(`shadcn's answer has no text at ${names.join(".")}`);
  return found;
}

const readItem = (style: string, name: string): Promise<unknown> => read(`/r/styles/ui-sdk-${style}/${name}.json`);

const PLACEHOLDER_IMPORT = /import \{ IconPlaceholder \} from "[^"]+";?\n/;
const PLACEHOLDER = /<IconPlaceholder([\s\S]*?)\/>/g;
const ICON_NAMES = /\s*(?:lucide|tabler|hugeicons|phosphor|remixicon)="\w+"/g;

/**
 * A file of components/ui in this style, as `shadcn add` would write it, with Lucide's icons. Its marks for
 * menus stay in, because the menu settings change while the preview is open. See menus.css.
 */
export async function partOf(style: string, name: string): Promise<string> {
  const files = at(await readItem(style, name), "files");
  const found: unknown = Array.isArray(files)
    ? files.find((file) => textAt(file, "path").endsWith(`/ui/${name}.tsx`))
    : undefined;
  const icons = new Set<string>();
  const text = textAt(found, "content")
    .replaceAll(`@/registry/ui-sdk-${style}/ui/`, "@/components/ui/")
    .replace(PLACEHOLDER_IMPORT, "")
    .replaceAll(PLACEHOLDER, (_, props: string) => {
      const icon = /lucide="(\w+)"/.exec(props)?.[1];
      if (icon === undefined) throw new Error(`An icon of ${name} in ${style} has no Lucide name`);
      icons.add(icon);
      return `<${icon}${props.replaceAll(ICON_NAMES, "")}/>`;
    });
  if (text.includes("@/registry/") || text.includes("IconPlaceholder")) {
    throw new Error(`${name} in ${style} imports something that this script does not know`);
  }
  return icons.size === 0 ? text : `import { ${[...icons].join(", ")} } from "lucide-react";\n${text}`;
}

// Fonts ----------------------------------------------------------------------------------------

export type Font = { name: string; family: string; package: string };

export const readFonts = (): Promise<Font[]> =>
  each(PRESET_FONTS, async (name) => {
    const item = await readItem("nova", `font-${name}`);
    return { name, family: textAt(item, "font", "family"), package: textAt(item, "font", "dependency") };
  });

// Colours --------------------------------------------------------------------------------------

const isGrey = (name: string): boolean => PRESET_BASE_COLORS.some((grey) => grey === name);

const starting = decodePreset(STARTING_PRESET) ?? DEFAULT_PRESET_CONFIG;

async function readColours(settings: Partial<PresetConfig>): Promise<Colours> {
  const preset = encodePreset({ ...starting, ...settings });
  const answer = await read(`/init?preset=${preset}&base=ui-sdk&template=vite`);
  return byMode((mode) => {
    const values = at(answer, "cssVars", mode);
    if (!isRecord(values)) throw new Error(`shadcn's answer has no ${mode} colours`);
    return Object.fromEntries(Object.keys(values).map((name) => [name, textAt(values, name)]));
  });
}

const pick = (from: Values, keep: (name: string, value: string) => boolean): Values =>
  Object.fromEntries(Object.entries(from).filter(([name, value]) => keep(name, value)));
const isChart = (name: string): boolean => name.startsWith("chart-");

export async function readLooks(): Promise<Looks> {
  const [first, second] = PRESET_BASE_COLORS;
  const greys = await byName(PRESET_BASE_COLORS, async (name) => {
    const colours = await readColours({ baseColor: name, theme: name, chartColor: name });
    return byMode((mode) => pick(colours[mode], (key) => key !== "radius"));
  });
  // A grey chart needs the same grey under it. The greys above have theirs already.
  const charts = await byName(
    PRESET_THEMES.filter((name) => !isGrey(name)),
    async (name) => {
      const colours = await readColours({ chartColor: name });
      return byMode((mode) => pick(colours[mode], isChart));
    },
  );
  // What a theme sets is what is the same on two different greys, and was not so in both of them already.
  const themes = await byName(
    PRESET_THEMES.filter((name) => !isGrey(name)),
    async (theme) => {
      const [one, other] = await Promise.all([
        readColours({ baseColor: first, theme, chartColor: first }),
        readColours({ baseColor: second, theme, chartColor: second }),
      ]);
      return byMode((mode) =>
        pick(one[mode], (key, value) => {
          const plain = [greys[first]?.[mode][key], greys[second]?.[mode][key]];
          const isSet = other[mode][key] === value && plain.some((grey) => grey !== value);
          return isSet && !isChart(key) && key !== "radius";
        }),
      );
    },
  );
  const radii = await byName(PRESET_RADII, async (radius) => (await readColours({ radius })).light.radius ?? "");
  const looks = { greys, themes, charts, radii };
  await check(looks);
  return looks;
}

/** A few looks put together here have to be the ones that shadcn puts together, or the preview would mislead. */
async function check(looks: Looks): Promise<void> {
  const tried: Partial<PresetConfig>[] = [
    {},
    { baseColor: "taupe", theme: "rose", chartColor: "sky", radius: "large" },
    { baseColor: "zinc", theme: "yellow", chartColor: "zinc", menuAccent: "bold" },
    { baseColor: "olive", theme: "olive", chartColor: "teal", radius: "none", menuAccent: "bold" },
    { baseColor: "mauve", theme: "lime", chartColor: "orange", radius: "small" },
    { baseColor: "mist", theme: "violet", chartColor: "violet", style: "sera", font: "lora" },
  ];
  await each(tried, async (settings) => {
    const [made, theirs] = [coloursOf(looks, { ...starting, ...settings }), await readColours(settings)];
    for (const mode of modes) {
      for (const [name, value] of Object.entries(theirs[mode])) {
        if (made[mode][name] === value) continue;
        throw new Error(
          `${JSON.stringify(settings)}: ${mode} ${name} is ${value} at shadcn and ${made[mode][name]} here`,
        );
      }
    }
  });
}
