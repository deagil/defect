import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { toOklch } from "../templates/shell-tanstack/src/gallery/colour.js";
import { blocksOf, noEdits, valuesIn, withEdits } from "../templates/shell-tanstack/src/gallery/theme-file.js";

const templates = join(import.meta.dirname, "../templates");
const files = (folder: string) => readdirSync(join(templates, folder));
const css = readFileSync(join(templates, "web-tanstack/src/styles.css"), "utf8");

void describe("the gallery's theme", () => {
  void it("reads the values of light and dark from the theme file", () => {
    assert.equal(valuesIn(css, "light").get("--primary"), "oklch(0.205 0 0)");
    assert.equal(valuesIn(css, "dark").get("--border"), "oklch(1 0 0 / 10%)");
    assert.equal(valuesIn(css, "light").get("--radius"), "0.625rem");
    assert.equal(valuesIn(css, "dark").has("--radius"), false);
  });

  void it("changes only the lines that were tuned, each in its own mode", () => {
    assert.equal(withEdits(css, noEdits), css);
    const tuned = withEdits(css, {
      light: { "--primary": "red", "--spacing": "0.3rem" },
      dark: { "--primary": "blue" },
    });
    const before = css.split("\n");
    const added = tuned.split("\n").filter((line) => !before.includes(line));
    assert.deepEqual(added, ["  --primary: red;", "  --spacing: 0.3rem;", "  --primary: blue;"]);
    assert.equal(tuned.split("\n").length, before.length + 1);
    assert.equal(valuesIn(tuned, "light").get("--primary-foreground"), "oklch(0.985 0 0)");
    // Dark comes after light, or light values would win in the dark.
    assert.ok(blocksOf(tuned).indexOf(".dark {") > blocksOf(tuned).indexOf(":root {"));
  });

  void it("turns a picked colour into oklch, and keeps it as see-through as it was", () => {
    assert.equal(toOklch("#ffffff"), "oklch(1 0 0)");
    assert.equal(toOklch("#000000", "oklch(1 0 0 / 10%)"), "oklch(0 0 0 / 10%)");
    assert.equal(toOklch("#ff0000"), "oklch(0.628 0.258 29.2)");
  });
});

void it("the gallery has examples of every component that comes with the shell, and of no other", () => {
  const components = ["shell-tanstack/src", "web-tanstack/src", "web-shared"].flatMap((from) =>
    files(`${from}/components/ui`),
  );
  assert.deepEqual(new Set(files("shell-tanstack/src/gallery/examples")), new Set(components));
});

void it("the assistant's parts are split into examples the gallery can read", () => {
  for (const name of files("assistant-tanstack/src/assistant/gallery")) {
    const source = readFileSync(join(templates, "assistant-tanstack/src/assistant/gallery", name), "utf8");
    assert.match(source, /^export const about =/m, `${name} does not say what it is about`);
    assert.match(source, /^export function /m, `${name} has no examples`);
  }
});
