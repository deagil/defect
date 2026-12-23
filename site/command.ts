import { encodePreset } from "shadcn/preset";

/** What build.ts takes from the CLI and from shadcn. */
export type Data = {
  product: string;
  /** What starts every command, up to the name of the subcommand. */
  command: string;
  features: {
    name: string;
    title: string;
    summary: string;
    onByDefault: boolean;
    requires: string[];
    /** Whether switching it makes a new app write its generated files again, by who the app is for. */
    regenerates: { one: boolean; many: boolean };
  }[];
  /** The style packs. The first is shadcn, whose look `Choices.look` changes. */
  packs: {
    name: string;
    title: string;
    summary: string;
  }[];
  /** The code of the look an app has without --preset. */
  startingPreset: string;
};

type Preset = NonNullable<Parameters<typeof encodePreset>[0]>;
export type Look = Omit<Preset, "theme" | "chartColor" | "menuAccent"> & {
  theme: Preset["theme"] | "grey";
};

export type Choices = {
  name: string;
  web: string;
  /** An app without a server, and so without what `tenants` and `features` say. */
  webOnly: boolean;
  runtime: string;
  tenants: "one" | "many";
  features: string[];
  /** The style pack. */
  style: string;
  look: Look;
};

/** shadcn's code for a look. The theme "grey" stands for whichever grey is chosen. */
export function presetOf(look: Look): string {
  const { theme, ...rest } = look;
  const colour = theme === "grey" ? look.baseColor : theme;
  return encodePreset({ ...rest, theme: colour, chartColor: colour, menuAccent: "subtle" });
}

/** Whether the web app has a style pack with a look of its own, which shadcn's settings do not change. */
export const hasPack = ({ web, style }: Choices, data: Data): boolean =>
  web !== "none" && style !== data.packs[0]?.name;

/** Whether shadcn has to change the look that every app starts with. */
export const hasLook = (choices: Choices, data: Data): boolean =>
  choices.web !== "none" && !hasPack(choices, data) && presetOf(choices.look) !== data.startingPreset;

/** Whether `spec:generate` has to run in the new app. The same as `specIsStale` in cli/src/ask.ts. */
export const needsGenerate = ({ features, tenants, webOnly }: Choices, data: Data): boolean =>
  !webOnly &&
  data.features.some(
    (feature) => features.includes(feature.name) !== feature.onByDefault && feature.regenerates[tenants],
  );

/** The command, in the pieces it may be broken between. The same as `asCommand` in cli/src/ask.ts, which a test checks. */
export function commandFor(choices: Choices, data: Data): string[] {
  const usual = data.features.filter((feature) => feature.onByDefault).map((feature) => feature.name);
  const added = choices.features.filter((name) => !usual.includes(name));
  const left = usual.filter((name) => !choices.features.includes(name));
  return [
    data.command,
    "new",
    `--name ${choices.name}`,
    `--web ${choices.web}`,
    `--runtime ${choices.runtime}`,
    !choices.webOnly && added.length > 0 ? `--with ${added.join(",")}` : "",
    !choices.webOnly && left.length > 0 ? `--without ${left.join(",")}` : "",
    choices.webOnly ? "--web-only" : choices.tenants === "many" ? "--multi-tenant" : "",
    hasPack(choices, data) ? `--style ${choices.style}` : "",
    hasLook(choices, data) ? `--preset ${presetOf(choices.look)}` : "",
  ].filter(Boolean);
}
