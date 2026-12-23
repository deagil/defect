import { decodePreset, isPresetCode, type PresetConfig } from "shadcn/preset";
import { coloursOf, type Looks, type Values } from "./colours";

/**
 * Runs first in the preview's page. It gives the page its look and starts the app that was made in that
 * style. The page around it says which look, in the address and later in messages. See ../README.md.
 */

/** Filled in by ../build.ts. */
declare const MADE: {
  starting: string;
  looks: Looks;
  fonts: Record<string, string>;
  /** The styles of shadcn, and the packs, that an app was made in. */
  apps: string[];
};

type Look = { preset: string; pack: string | undefined; pointer: boolean; dark: boolean };

const root = document.documentElement;
const { starting, looks, fonts, apps } = MADE;

const isOn = (value: unknown, usual: boolean): boolean =>
  value === undefined ? usual : value === true || value === "1" || value === "true";

/** Anything that is missing or not known stays as it is in a new app. */
function readLook(given: Record<string, unknown>): Look {
  const { preset, pack, pointer, dark } = given;
  return {
    preset: typeof preset === "string" && isPresetCode(preset) && decodePreset(preset) ? preset : starting,
    pack: typeof pack === "string" && apps.includes(pack) ? pack : undefined,
    pointer: isOn(pointer, true),
    dark: isOn(dark, false),
  };
}

const configOf = (preset: string): PresetConfig => {
  const config = decodePreset(preset) ?? decodePreset(starting);
  if (!config) throw new Error(`shadcn does not know ${starting}`);
  return config;
};

const appOf = ({ pack, preset }: Look): string => pack ?? configOf(preset).style;

const inserted = new Set<string>();

/** Adds a stylesheet, once. */
function addStyles(href: string): Promise<void> {
  if (inserted.has(href)) return Promise.resolve();
  inserted.add(href);
  return new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.addEventListener("load", () => resolve());
    link.addEventListener("error", () => resolve());
    document.head.append(link);
  });
}

const theme = document.createElement("style");
const block = (selector: string, values: Values): string =>
  `${selector}{${Object.entries(values)
    .map(([name, value]) => `--${name}:${value}`)
    .join(";")}}`;

/** Only the chosen fonts are loaded. */
function useFont(name: string): string {
  void addStyles(`fonts/${name}.css`);
  return fonts[name] ?? "sans-serif";
}

function apply(look: Look): void {
  root.classList.toggle("dark", look.dark);
  root.dataset.pointer = String(look.pointer);
  // A pack has its own theme.
  if (look.pack !== undefined) return;
  const config = configOf(look.preset);
  const { light, dark } = coloursOf(looks, config);
  const font = useFont(config.font);
  const heading = config.fontHeading === "inherit" ? font : useFont(config.fontHeading);
  root.dataset.menu = config.menuColor.replace("-", " ");
  theme.textContent = [
    block(":root", { ...light, "look-font": font, "look-heading": heading }),
    block(".dark, [data-menu~=inverted] .menu-target", dark),
  ].join("\n");
}

let current = readLook(Object.fromEntries(new URLSearchParams(location.hash.slice(1))));

window.addEventListener("message", ({ source, data }: MessageEvent<unknown>) => {
  if (source !== window.parent || typeof data !== "object" || data === null) return;
  if (Reflect.get(data, "type") !== "look") return;
  const next = readLook({ ...current, ...data });
  if (appOf(next) === appOf(current)) {
    current = next;
    apply(next);
    return;
  }
  // Each style is an app of its own, so another one means loading again. The page says when it is ready.
  const address = new URLSearchParams({
    preset: next.preset,
    pointer: next.pointer ? "1" : "0",
    dark: next.dark ? "1" : "0",
    ...(next.pack === undefined ? {} : { pack: next.pack }),
  });
  location.replace(`#${address}`);
  location.reload();
});

async function start(): Promise<void> {
  apply(current);
  const app = appOf(current);
  await addStyles(`${app}.css`);
  // After the app's own, to win over the theme in it.
  document.head.append(theme);
  const script = document.createElement("script");
  script.src = `${app}.js`;
  document.body.append(script);
}

void start();
