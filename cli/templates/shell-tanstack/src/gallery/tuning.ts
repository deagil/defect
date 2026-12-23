import { useMemo, useSyncExternalStore } from "react";
import { stored } from "@/shell/stored";
import css from "@/styles.css?raw";
import { type Edits, type Mode, noEdits, valuesIn, withEdits } from "./theme-file";

const saved = { light: valuesIn(css, "light"), dark: valuesIn(css, "dark") };

/** Tailwind's unit for every gap and height. The theme file has it only once it is changed. */
export const SPACING = "--spacing";
saved.light.set(SPACING, saved.light.get(SPACING) ?? "0.25rem");

/** Every value that can be tuned: those the theme file sets, and the spacing. */
export const tokens = [...saved.light.keys()];

const isEdits = (value: unknown): value is Edits =>
  typeof value === "object" && value !== null && "light" in value && "dark" in value;

const parse = (text: string): Edits => {
  const value: unknown = JSON.parse(text);
  return isEdits(value) ? value : noEdits;
};

const NONE = JSON.stringify(noEdits);
/** What has been tuned. It is kept in this browser until it is reset. */
const kept = stored<string>("gallery-theme", NONE, (value): value is string => value.startsWith("{"));

export const reset = (): void => kept.set(NONE);

/** The mode whose block sets this value. One with no dark value of its own is the same in both. */
const ownerOf = (name: string, mode: Mode): Mode => (saved.dark.has(name) ? mode : "light");

export function tune(name: string, value: string, mode: Mode): void {
  const owner = ownerOf(name, mode);
  const edits = parse(kept.get());
  const { [name]: _before, ...others } = edits[owner];
  // Back at the file's own value, there is nothing to carry over.
  const values = saved[owner].get(name) === value ? others : { ...others, [name]: value };
  kept.set(JSON.stringify({ ...edits, [owner]: values }));
}

/** The whole theme file as it would be with what has been tuned. */
export const tunedFile = (): string => withEdits(css, parse(kept.get()));

export type Tuning = {
  file: string;
  /** How many values differ from the theme file. */
  changes: number;
  valueOf: (name: string, mode: Mode) => string;
  isChanged: (name: string, mode: Mode) => boolean;
};

export function useTuning(): Tuning {
  const text = kept.use();
  return useMemo(() => {
    const edits = parse(text);
    return {
      file: withEdits(css, edits),
      changes: Object.keys(edits.light).length + Object.keys(edits.dark).length,
      valueOf: (name, mode) => {
        const owner = ownerOf(name, mode);
        return edits[owner][name] ?? saved[owner].get(name) ?? "";
      },
      isChanged: (name, mode) => name in edits[ownerOf(name, mode)],
    };
  }, [text]);
}

/** Whether the page is light or dark now, whoever decided it. */
export const useMode = (): Mode =>
  useSyncExternalStore(
    (listener) => {
      const observer = new MutationObserver(listener);
      observer.observe(document.documentElement, { attributeFilter: ["class"] });
      return () => observer.disconnect();
    },
    () => (document.documentElement.classList.contains("dark") ? "dark" : "light"),
    () => "light",
  );
