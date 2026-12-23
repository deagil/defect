/** Reads and changes the theme's values in the text of src/styles.css. */

export type Mode = "light" | "dark";
/** New values by name, such as `--primary`. */
export type Edits = Record<Mode, Record<string, string>>;

export const noEdits: Edits = { light: {}, dark: {} };

/** Light values are for every page, and dark ones go over them. */
const BLOCKS: Record<Mode, RegExp> = {
  light: /^:root \{\n([^}]*)\}/m,
  dark: /^\.dark \{\n([^}]*)\}/m,
};

/** The values that one of the blocks sets, in its order. */
export function valuesIn(css: string, mode: Mode): Map<string, string> {
  const block = BLOCKS[mode].exec(css)?.[1] ?? "";
  return new Map([...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(([, name = "", value = ""]) => [name, value]));
}

/** The same file with the new values in it. One that a block does not set yet is added at its end. */
export function withEdits(css: string, edits: Edits): string {
  let changed = css;
  for (const mode of ["light", "dark"] as const) {
    for (const [name, value] of Object.entries(edits[mode])) {
      changed = changed.replace(BLOCKS[mode], (block) => {
        const line = new RegExp(`^(\\s*${name}:)[^;]*;`, "m");
        return line.test(block)
          ? block.replace(line, (_, start: string) => `${start} ${value};`)
          : block.replace(/\}$/, `  ${name}: ${value};\n}`);
      });
    }
  }
  return changed;
}

/** Only the two blocks, to lay over the page's own theme. */
export const blocksOf = (css: string): string =>
  (["light", "dark"] as const).map((mode) => BLOCKS[mode].exec(css)?.[0] ?? "").join("\n");
