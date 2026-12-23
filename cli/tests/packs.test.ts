// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { addFeature, readManifest } from "../src/change-feature.js";
import { packs, packsFor } from "../src/packs.js";
import { repoRoot } from "../src/place.js";
import { scaffold } from "../src/scaffold.js";
import { presetProblem } from "../src/style.js";
import { blocksOf, valuesIn } from "../templates/shell-tanstack/src/gallery/theme-file.js";

const folder = mkdtempSync(join(tmpdir(), "defect-packs-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const templates = join(repoRoot, "cli/templates");
const read = (...path: string[]) => readFileSync(join(...path), "utf8");
const filesIn = (path: string) =>
  readdirSync(path, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => /\.\w+$/.test(file));
const partsOf = (source: string) => [
  ...(/^export \{([^}]*)\}/m.exec(source)?.[1] ?? "").split(",").flatMap((part) => part.trim() || []),
  ...[...source.matchAll(/^export (?:function|type) (\w+)/gm)].flatMap(([, part]) => part ?? []),
];

void it("offers Factory and Godu only in a copy of Defect's repository", () => {
  assert.deepEqual(
    packsFor(false).map((pack) => pack.name),
    ["shadcn"],
  );
  assert.deepEqual(packsFor(true), packs);
});

for (const { name: style, packages = {} } of packs.slice(1)) {
  void describe(`the ${style} style pack`, () => {
    const pack = join(templates, `style-${style}`);
    const files = filesIn(pack);

    void it("only replaces files that the web app or the shell has, and keeps what they export", () => {
      const sources = ["web-tanstack/src", "web-shared", "shell-tanstack/src", "assistant-tanstack/src"].map((from) =>
        join(templates, from),
      );
      for (const file of files) {
        const source = sources.find((from) => existsSync(join(from, file)));
        assert.ok(source, `${file} is in no template`);
        const parts = partsOf(read(pack, file));
        for (const part of partsOf(read(source, file))) assert.ok(parts.includes(part), `${file} lacks ${part}`);
      }
    });

    void it("has every colour that the template's theme has, in light and dark", () => {
      const [theirs, ours] = [read(templates, "web-tanstack/src/styles.css"), read(pack, "styles.css")];
      for (const mode of ["light", "dark"] as const) {
        const names = valuesIn(ours, mode);
        for (const name of valuesIn(theirs, mode).keys()) assert.ok(names.has(name), `${mode} has no ${name}`);
      }
      assert.ok(blocksOf(ours).includes(".dark {"));
      for (const name of Object.keys(packages)) assert.ok(ours.includes(`@import "${name}"`));
    });

    for (const web of ["tanstack", "next"] as const) {
      void it(`styles a ${web} app, and nothing that the app does not have`, () => {
        const dir = join(folder, `${style}-${web}`);
        scaffold({ name: "app", dir, web, runtime: "node", features: [], style });
        assert.equal(readManifest(dir).features.web?.style, style);
        const source = join(dir, "apps/web", web === "next" ? "" : "src");
        const css = web === "next" ? "app/globals.css" : "styles.css";
        assert.equal(read(source, css), read(pack, "styles.css"));
        assert.equal(read(source, "components/ui/textarea.tsx"), read(pack, "components/ui/textarea.tsx"));
        assert.ok(!existsSync(join(source, "components/ui/tabs.tsx")));
        const { dependencies } = JSON.parse(read(dir, "apps/web/package.json"));
        for (const [name, version] of Object.entries(packages)) assert.equal(dependencies[name], version);
        assert.equal("@fontsource-variable/geist" in dependencies, false);
        if (web === "next") return;
        // What is added later comes in the same style.
        addFeature(dir, "shell");
        addFeature(dir, "assistant");
        for (const file of files) assert.equal(read(source, file), read(pack, file), file);
      });
    }

    void it("does not go together with a preset, which changes shadcn's look", () => {
      assert.match(presetProblem("nova", "next", style) ?? "", /has its own/);
      assert.equal(presetProblem("nova", "next", "shadcn"), undefined);
    });
  });
}
