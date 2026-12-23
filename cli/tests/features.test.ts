// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, before as beforeAll, describe, it } from "node:test";
import { addFeature, readManifest, removeFeature } from "../src/change-feature.js";
import type { Feature } from "../src/features/feature.js";
import { choose, features, withRequired } from "../src/features/index.js";
import { switchOff, switchOn } from "../src/regions.js";
import { scaffold } from "../src/scaffold.js";
import { markNotes, notesFeature } from "./notes-feature.js";

const folder = mkdtempSync(join(tmpdir(), "defect-cli-"));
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
    "  // defect:feature x",
    "  b",
    "  // defect:end x",
    "c",
    "// defect:feature x",
    "d",
    "// defect:end x",
  ].join("\n");

  void it("switches a feature off and back on", () => {
    const off = switchOff(source, "x", "f.ts");
    assert.equal(off, ["a", "  // defect:feature x (off)", "c", "// defect:feature x (off)"].join("\n"));
    assert.equal(switchOn(off, source, "x", "f.ts"), source);
  });

  void it("refuses markers that do not match the regions", () => {
    assert.throws(
      () => switchOn("a\n// defect:feature x (off)", source, "x", "f.ts"),
      /1 .* markers where Defect has 2/,
    );
    assert.throws(() => switchOff("// defect:feature x\n", "x", "f.ts"), /never closed/);
  });
});

void describe("features", () => {
  for (const feature of ["mcp", "docs", "workflows", "otel", "email", "storage", "web", "shell", "assistant"]) {
    void it(`returns the app to the same files after removing and adding ${feature}, or adding and removing it`, () => {
      const app = make(`with-${feature}`, {
        web: ["web", "shell", "assistant"].includes(feature) ? "tanstack" : "none",
        // With either of these, workflows could not be removed.
        features: [
          "mcp",
          "docs",
          "workflows",
          "otel",
          ...["email", "storage", "shell"].filter((name) => name === feature),
          ...(feature === "assistant" ? ["shell", "assistant"] : []),
        ],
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

  void it("puts the shell only in a TanStack web app, and makes one if there is none", () => {
    const next = make("shell-next", { web: "next" });
    const before = snapshot(next);
    assert.throws(() => addFeature(next, "shell"), /shell works only in a web app made with --web tanstack/);
    assert.deepEqual(snapshot(next), before);
    const app = make("shell-alone");
    addFeature(app, "shell");
    assert.deepEqual(Object.keys(readManifest(app).features), ["docs", "mcp", "shell", "web"]);
    assert.throws(() => removeFeature(app, "web"), /web is required by shell/);
  });

  void it("gives the assistant's part of the server only to apps that have it", () => {
    const without = make("assistant-off", { web: "tanstack", features: ["shell"] });
    assert.ok(!existsSync(join(without, "apps/server/src/surfaces/assistant.ts")));
    assert.doesNotMatch(readFileSync(join(without, "apps/server/package.json"), "utf8"), /ai-anthropic/);
    assert.doesNotMatch(readFileSync(join(without, "apps/web/package.json"), "utf8"), /ai-client/);
    assert.doesNotMatch(readFileSync(join(without, ".env.example"), "utf8"), /ANTHROPIC/);
    const app = make("assistant-on", { web: "tanstack", features: ["assistant"] });
    assert.deepEqual(Object.keys(readManifest(app).features), ["assistant", "shell", "web"]);
    assert.ok(existsSync(join(app, "apps/server/src/surfaces/assistant.ts")));
    assert.throws(() => removeFeature(app, "shell"), /shell is required by assistant/);
  });

  void it("moves a home page that the app has changed into the shell, and leaves its list of routes", () => {
    const app = make("shell-late", { web: "tanstack" });
    const home = join(app, "apps/web/src/routes/index.tsx");
    const routes = join(app, "apps/web/src/routeTree.gen.ts");
    writeFileSync(home, readFileSync(home, "utf8").replace("<ApiStatus />", "<p>Ours</p>"));
    writeFileSync(routes, "// With a page of our own\n");
    addFeature(app, "shell");
    assert.ok(!existsSync(home));
    const moved = readFileSync(join(app, "apps/web/src/routes/_app/index.tsx"), "utf8");
    assert.match(moved, /createFileRoute\("\/_app\/"\)[\s\S]*Ours/);
    assert.equal(readFileSync(routes, "utf8"), "// With a page of our own\n");
  });

  void it("gives the pages about an organisation's people to multi-tenant apps only", () => {
    for (const multiTenant of [false, true]) {
      const app = make(`shell-${multiTenant}`, { web: "tanstack", features: ["shell"], multiTenant });
      const web = (path: string) => join(app, "apps/web/src", path);
      assert.equal(existsSync(web("routes/_app/members.tsx")), multiTenant);
      assert.equal(readFileSync(web("shell/app.ts"), "utf8").includes("/members"), multiTenant);
      // Every page has its place in the list of routes, and no other does.
      const listed = [...readFileSync(web("routeTree.gen.ts"), "utf8").matchAll(/from '\.\/(routes\/.+)'/g)];
      const pages = readdirSync(web("routes"), { recursive: true, encoding: "utf8" }).filter((each) =>
        each.endsWith(".tsx"),
      );
      assert.deepEqual(
        listed.map((match) => `${match[1]}.tsx`).toSorted(),
        pages.map((each) => `routes/${each}`).toSorted(),
      );
    }
  });

  void it("refuses to remove the shell while a page of the app uses it", () => {
    const app = make("shell-used", { web: "tanstack", features: ["shell"] });
    writeFileSync(join(app, "apps/web/src/routes/_app/projects.tsx"), 'export { Page } from "@/shell/page";\n');
    assert.throws(() => removeFeature(app, "shell"), /projects\.tsx imports @\/shell\/page/);
  });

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

  void it("starts the folder for files with dev in a new app that has storage, and in no other", () => {
    assert.ok(programs(make("files", { features: ["workflows", "storage"] })).includes("dev:storage"));
    assert.ok(!programs(make("no-files")).includes("dev:storage"));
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
    assert.match(server, /\/\/ defect:feature mcp \(off\)/);
    assert.doesNotMatch(server, /mcp\.js/);
    const pkg = readFileSync(join(app, "apps/server/package.json"), "utf8");
    assert.doesNotMatch(pkg, /modelcontextprotocol/);
  });

  void it("refuses an app from when Defect was called dstack, and changes nothing", () => {
    const app = make("old-name");
    renameSync(join(app, "defect.json"), join(app, "dstack.json"));
    assert.throws(() => addFeature(app, "workflows"), /was made with dstack.*\n.* new$/);
    assert.throws(() => removeFeature(app, "docs"), /was made with dstack/);
    assert.ok(existsSync(join(app, "apps/server/src/surfaces/docs-page.ts")));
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

const read = (app: string, path: string) => readFileSync(join(app, path), "utf8");

void describe("a feature that brings everything a feature can", () => {
  const notes = notesFeature(join(folder, "notes"));
  /** Needs notes, and has a file in a folder and a region in a file that workflows owns. */
  const reminders: Feature = {
    ...notes,
    name: "reminders",
    requires: ["notes", "workflows"],
    files: () => [{ from: "README.md", to: "apps/server/src/workflows/reminders.md" }],
    regions: () => [],
    env: () => "REMINDERS=\n",
    service: () => "  reminders:\n    image: nginx:1-alpine\n",
    scripts: () => ({}),
  };
  beforeAll(() => features.push(notes, reminders));
  after(() => features.splice(features.indexOf(notes), 2));

  for (const multiTenant of [false, true]) {
    void it(`can be added and removed${multiTenant ? " in a multi-tenant app" : ""}`, () => {
      const app = make(`notes-${multiTenant}`, { multiTenant });
      markNotes(app);
      const before = snapshot(app);
      assert.match(addFeature(app, "notes").message, /Copy them to \.env/);
      const added = snapshot(app);

      const port = /^NOTES_URL=http:\/\/127\.0\.0\.1:(\d+)$/m.exec(settings(app))?.[1];
      assert.ok(port);
      assert.match(
        read(app, "compose.yaml"),
        new RegExp(`^  notes:\\n.*\\n.*\\n      - 127\\.0\\.0\\.1:${port}:80$`, "m"),
      );
      assert.match(read(app, "apps/server/src/actions/index.ts"), /^ {2}notesAdd,$/m);
      assert.match(read(app, "apps/server/src/env.ts"), /NOTES_URL: Config/);
      assert.match(read(app, "apps/server/src/db/schema.ts"), /notes-schema/);
      assert.equal(/org_id/.test(read(app, "apps/server/src/db/migrations/notes/0001_notes.sql")), multiTenant);
      assert.ok(programs(app).includes("dev:notes"));

      assert.match(removeFeature(app, "notes").message, /tables stay/);
      assert.deepEqual(snapshot(app), before);
      addFeature(app, "notes");
      assert.deepEqual(snapshot(app), added);
    });
  }

  void it("finds its place in the settings and services of an app older than the feature", () => {
    const app = make("older");
    markNotes(app);
    for (const file of [".env.example", "compose.yaml"]) {
      const text = read(app, file).replaceAll(/^ *# defect:feature (notes|reminders) \(off\)\n/gm, "");
      assert.doesNotMatch(text, /notes/);
      writeFileSync(join(app, file), text);
    }
    addFeature(app, "notes");
    const services = read(app, "compose.yaml");
    assert.ok(services.indexOf("  notes:") > services.indexOf("  postgres:"));
    assert.ok(services.indexOf("  notes:") < services.indexOf("\nvolumes:"));
    assert.match(settings(app), /^NOTES_URL=/m);
    const added = snapshot(app);
    removeFeature(app, "notes");
    addFeature(app, "notes");
    assert.deepEqual(snapshot(app), added);
  });

  void it("comes along with a feature that requires it, and cannot be removed before it", () => {
    const app = make("requires");
    markNotes(app);
    const before = snapshot(app);
    assert.match(addFeature(app, "reminders").message, /added reminders, and notes and workflows, which it requires/);
    assert.deepEqual(Object.keys(readManifest(app).features), ["docs", "mcp", "notes", "reminders", "workflows"]);
    assert.throws(() => removeFeature(app, "notes"), /required by reminders/);
    for (const name of ["reminders", "workflows", "notes"]) removeFeature(app, name);
    assert.deepEqual(snapshot(app), before);
  });

  void it("comes along at creation too", () => {
    assert.deepEqual(withRequired(["reminders"]), ["notes", "workflows", "reminders"]);
    assert.deepEqual(choose(["docs", "mcp", "reminders"], ["docs"]), ["mcp", "notes", "workflows", "reminders"]);
    assert.throws(() => choose(["reminders"], ["workflows"]), /--without workflows: reminders requires it/);
  });

  void it("stays out when it has files in a folder of another feature, until it is added itself", () => {
    const histories = "apps/server/src/workflows/histories";
    const saved: Feature = {
      name: "saved",
      title: "Saved",
      summary: "Owns a folder inside the folder of workflows",
      onByDefault: false,
      requires: ["workflows"],
      files: () => [{ from: "backends/effect/src/workflows/histories", to: histories }],
    };
    features.push(saved);
    try {
      const app = make("nested");
      addFeature(app, "workflows");
      assert.ok(existsSync(join(app, "apps/server/src/workflows/index.ts")));
      assert.ok(!existsSync(join(app, histories)));
      addFeature(app, "saved");
      assert.ok(existsSync(join(app, histories)));
    } finally {
      features.splice(features.indexOf(saved), 1);
    }
  });
});
