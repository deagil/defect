import type { PresetConfig } from "shadcn/preset";

export type Values = Record<string, string>;
export type Colours = { light: Values; dark: Values };
export type Looks = {
  /** Every colour, for each grey. */
  greys: Record<string, Colours>;
  /** What a colour theme changes of the grey under it. */
  themes: Record<string, Colours>;
  charts: Record<string, Colours>;
  radii: Record<string, string>;
};

export const modes = ["light", "dark"] as const;
export const byMode = (make: (mode: (typeof modes)[number]) => Values): Colours => ({
  light: make("light"),
  dark: make("dark"),
});

/** Puts the colours of one look together, as shadcn does. The page does this for each choice. */
export function coloursOf(looks: Looks, { baseColor, theme, chartColor, menuAccent, radius }: PresetConfig): Colours {
  return byMode((mode) => {
    const values: Values = {
      ...looks.greys[baseColor]?.[mode],
      ...looks.themes[theme]?.[mode],
      ...(chartColor === undefined ? {} : looks.charts[chartColor]?.[mode]),
    };
    if (menuAccent === "bold") {
      Object.assign(values, { accent: values.primary, "accent-foreground": values["primary-foreground"] });
    }
    return mode === "light" ? { ...values, radius: looks.radii[radius] ?? "" } : values;
  });
}
