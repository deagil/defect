// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, describe, it } from "node:test";
import { addFeature, readManifest, removeFeature, switchOff, switchOn } from "../src/features.js";
import { scaffold } from "../src/scaffold.js";

const folder = mkdtempSync(join(tmpdir(), "dstack-cli-"));
after(() => rmSync(folder, { recursive: true, force: true }));

/** Every file in the app and a hash of its contents, so two states can be compared. */
function snapshot(app: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === ".git") continue;
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(app, path)] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  walk(app);
  return files;
}

const make = (name: string, more: Partial<Parameters<typeof scaffold>[0]> = {}) => {
  const dir = join(folder, name);
  scaffold({ name, dir, web: "none", runtime: "node", features: ["mcp", "docs"], ...more });
  return dir;
};

void describe("regions", () => {
  const source = [
    "a",
    "  // dstack:feature x",
    "  b",
    "  // dstack:end x",
    "c",
    "// dstack:feature x",
    "d",
    "// dstack:end x",
  ].join("\n");

  void it("switches a feature off and back on", () => {
    const off = switchOff(source, "x", "f.ts");
    assert.equal(off, ["a", "  // dstack:feature x (off)", "c", "// dstack:feature x (off)"].join("\n"));
    assert.equal(switchOn(off, source, "x", "f.ts"), source);
  });

  void it("refuses markers that do not match the regions", () => {
    assert.throws(
      () => switchOn("a\n// dstack:feature x (off)", source, "x", "f.ts"),
      /1 .* markers where dstack has 2/,
    );
    assert.throws(() => switchOff("// dstack:feature x\n", "x", "f.ts"), /never closed/);
  });
});

void describe("features", () => {
  for (const feature of ["mcp", "docs", "workflows", "otel", "web"]) {
    void it(`returns the app to the same files after removing and adding ${feature}, or adding and removing it`, () => {
      const app = make(`with-${feature}`, {
        web: feature === "web" ? "tanstack" : "none",
        features: ["mcp", "docs", "workflows", "otel"],
      });
      const before = snapshot(app);
      removeFeature(app, feature);
      assert.notDeepEqual(snapshot(app), before);
      const removed = snapshot(app);
      addFeature(app, feature, feature === "web" ? { template: "tanstack" } : {});
      assert.deepEqual(snapshot(app), before);
      removeFeature(app, feature);
      assert.deepEqual(snapshot(app), removed);
    });
  }

  void it("does nothing when a feature is added twice or removed twice", () => {
    const app = make("twice");
    const before = snapshot(app);
    assert.equal(addFeature(app, "mcp").changed, false);
    assert.deepEqual(snapshot(app), before);
    removeFeature(app, "mcp");
    const removed = snapshot(app);
    assert.equal(removeFeature(app, "mcp").changed, false);
    assert.deepEqual(snapshot(app), removed);
  });

  void it("leaves workflows out unless asked for, with no engine and no startWorkflow", () => {
    const app = make("plain");
    assert.equal(readManifest(app).features.workflows, undefined);
    const action = readFileSync(join(app, "apps/server/src/core/action.ts"), "utf8");
    assert.doesNotMatch(action, /startWorkflow/);
    assert.doesNotMatch(readFileSync(join(app, "apps/server/src/server.ts"), "utf8"), /workflows\/index/);
    assert.throws(() => statSync(join(app, "apps/server/src/workflows")));
  });

  void it("installs no OpenTelemetry package without the otel feature", () => {
    const app = make("no-otel", { features: ["mcp", "docs", "workflows"] });
    assert.doesNotMatch(readFileSync(join(app, "apps/server/package.json"), "utf8"), /opentelemetry/);
    assert.doesNotMatch(readFileSync(join(app, "apps/server/src/server.ts"), "utf8"), /core\/otel/);
    assert.throws(() => statSync(join(app, "apps/server/src/core/otel.ts")));
  });

  void it("leaves a feature out at creation as if it had been removed", () => {
    const app = make("without", { features: ["docs"] });
    assert.deepEqual(Object.keys(readManifest(app).features), ["docs"]);
    const server = readFileSync(join(app, "apps/server/src/server.ts"), "utf8");
    assert.match(server, /\/\/ dstack:feature mcp \(off\)/);
    assert.doesNotMatch(server, /mcp\.js/);
    const pkg = readFileSync(join(app, "apps/server/package.json"), "utf8");
    assert.doesNotMatch(pkg, /modelcontextprotocol/);
  });

  void it("refuses an app on the classic backend, whose files are not here", () => {
    const app = make("old-classic");
    const path = join(app, "dstack.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), backend: "classic" }));
    assert.throws(() => addFeature(app, "workflows"), /classic branch/);
  });

  void it("refuses to remove a feature that other code still imports", () => {
    const app = make("dangling");
    writeFileSync(join(app, "apps/server/src/extra.ts"), 'export { docsHtml } from "./surfaces/docs-page.js";\n');
    assert.throws(() => removeFeature(app, "docs"), /src\/extra\.ts imports \.\/surfaces\/docs-page\.js/);
    assert.ok(readManifest(app).features.docs);
  });
});

const settings = (app: string) => readFileSync(join(app, ".env.example"), "utf8");
const programs = (app: string): string[] =>
  Object.keys(JSON.parse(readFileSync(join(app, "package.json"), "utf8")).scripts).filter((name) =>
    name.startsWith("dev:"),
  );

void describe("ports", () => {
  void it("gives port 3000 to the web app if there is one, and to the server if not", () => {
    const app = make("ports");
    const before = snapshot(app);
    assert.doesNotMatch(settings(app), /^PORT=/m);
    assert.deepEqual(programs(app), ["dev:server", "dev:studio"]);
    addFeature(app, "web", { template: "tanstack" });
    assert.match(settings(app), /^PORT=3001$/m);
    assert.match(settings(app), /^BETTER_AUTH_URL=http:\/\/localhost:3000$/m);
    assert.deepEqual(programs(app), ["dev:server", "dev:studio", "dev:web"]);
    removeFeature(app, "web");
    assert.deepEqual(snapshot(app), before);
  });
});
