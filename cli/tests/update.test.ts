// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before as beforeAll, describe, it } from "node:test";
import { readManifest } from "../src/change-feature.js";
import { writeLock } from "../src/checks-lock.js";
import type { NewOptions } from "../src/index.js";
import { rebasePackage } from "../src/merge-package.js";
import { scaffold } from "../src/scaffold.js";
import { applyStyle, presetProblem } from "../src/style.js";
import { mergeUpdate, report, requireCurrent, type Updated } from "../src/update.js";

const folder = mkdtempSync(join(tmpdir(), "defect-update-test-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const NEW = "b".repeat(40);
const SERVER = "apps/server/src";
const CHECK = "checks/scripts/check-migrations.ts";

const read = (app: string, path: string) => readFileSync(join(app, path), "utf8");
function edit(app: string, path: string, from: string | RegExp, to: string): void {
  const text = read(app, path);
  const edited = text.replace(from, to);
  assert.notEqual(edited, text, `${path} has no ${from}`);
  writeFileSync(join(app, path), edited);
}
const run = (app: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
    cwd: app,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
function commit(app: string): void {
  run(app, "add", "--all");
  run(app, "commit", "--quiet", "--message", "work");
}

/** Makes an app as an older Defect would have, which differs from this one in a few places. */
function makeOld(options: NewOptions): void {
  scaffold(options);
  const app = options.dir;
  edit(app, `${SERVER}/core/log.ts`, "\n", "\n// An older first line.\n");
  edit(app, `${SERVER}/actions/index.ts`, /healthGet, | {2}healthGet,\n/, "");
  edit(app, `${SERVER}/db/schema.ts`, "Add your own tables here", "Your tables go here");
  edit(app, "scripts/dev.ts", "spawnSync", "spawnSync /* older */");
  edit(app, "apps/server/package.json", '"effect": "', '"effect": "0.0.1-');
  edit(app, ".env.example", "BETTER_AUTH_SECRET=\n", "");
  writeFileSync(join(app, "docs/OLD.md"), "Gone since.\n");
  // It had no sign-in page.
  rmSync(join(app, "apps/web/src/routes/sign-in.tsx"), { force: true });
  // Its first migration was among the app's.
  const migrations = join(app, SERVER, "db/migrations");
  writeFileSync(join(migrations, "0001_init.sql"), read(app, `${SERVER}/db/migrations/defect/0001_init.sql`));
  rmSync(join(migrations, "defect/0001_init.sql"));
  appendFileSync(join(app, CHECK), "// An older last line.\n");
  writeLock(app);
}

function oldApp(name: string, more: Partial<NewOptions> = {}): string {
  const dir = join(folder, name);
  makeOld({ name, dir, web: "none", runtime: "node", features: ["mcp", "docs"], ...more });
  commit(dir);
  return dir;
}

/** Every file of an app but defect.json, with a hash of its contents. */
function listed(app: string): string {
  run(app, "add", "--all");
  return run(app, "ls-files", "--stage", "--", ".", ":!defect.json");
}

const KINDS: Record<string, Partial<NewOptions>> = {
  "single-tenant": { web: "tanstack", runtime: "bun" },
  "multi-tenant": { multiTenant: true, features: ["workflows", "docs"] },
  next: { web: "next" },
  styled: { web: "tanstack", features: ["docs", "shell"], style: "factory" },
};

for (const [name, more] of Object.entries(KINDS)) {
  void describe(`updating an app nobody edited: ${name}`, () => {
    let app = "";
    let result: Updated;
    let files: { updated: string; fresh: string };
    beforeAll(() => {
      app = oldApp(name, more);
      result = mergeUpdate(app, NEW, makeOld);
      const fresh = join(folder, `${name}-fresh`);
      scaffold({ name, dir: fresh, web: "none", runtime: "node", features: ["mcp", "docs"], ...more });
      files = { updated: listed(app), fresh: listed(fresh) };
    });

    void it("makes it the same as a new one", () => {
      assert.equal(files.updated, files.fresh);
      assert.equal(readManifest(app).version, NEW);
    });

    void it("reports no clash, the new setting, and no new migration for one that moved", () => {
      const { conflicts, merged, settings, migrations } = result;
      assert.deepEqual(
        { conflicts, merged, settings, migrations },
        { conflicts: [], merged: [], settings: ["BETTER_AUTH_SECRET"], migrations: false },
      );
    });

    void it("says to build a TanStack app that got a page, because its route tree lists none of it", () => {
      const text = report(app, "a".repeat(40), NEW, result);
      assert.equal(text.includes("then bun run --cwd apps/web build"), name === "single-tenant");
    });
  });
}

/** The same, for an app without a server. */
function makeOldSite(options: NewOptions): void {
  scaffold(options);
  edit(options.dir, "AGENTS.md", "\n", "\nAn older line.\n");
  edit(options.dir, "apps/web/package.json", '"react": "', '"react": "0.0.1-');
  appendFileSync(join(options.dir, "checks/scripts/quality.ts"), "// An older last line.\n");
  writeLock(options.dir);
}

void describe("updating an app that is only a web app", () => {
  const app = join(folder, "site");
  let result: Updated;
  let files: { updated: string; fresh: string };
  beforeAll(() => {
    const options: NewOptions = {
      name: "site",
      dir: app,
      web: "tanstack",
      runtime: "bun",
      webOnly: true,
      features: [],
    };
    makeOldSite(options);
    commit(app);
    result = mergeUpdate(app, NEW, makeOldSite);
    const fresh = join(folder, "site-fresh");
    scaffold({ ...options, dir: fresh });
    files = { updated: listed(app), fresh: listed(fresh) };
  });

  void it("makes it the same as a new one", () => {
    assert.equal(files.updated, files.fresh);
    assert.equal(readManifest(app).webOnly, true);
    assert.deepEqual(result.conflicts, []);
  });

  void it("leaves the server out of what to do next", () => {
    assert.doesNotMatch(report(app, "a".repeat(40), NEW, result), /spec:generate/);
  });
});

void describe("updating an app its owner edited", () => {
  let app = "";
  let result: Updated;
  let undone = "";
  beforeAll(() => {
    const dir = oldApp("edited");
    writeFileSync(join(dir, "README.md"), "Mine.\n");
    writeFileSync(join(dir, SERVER, "db/migrations/0002_customers.sql"), "CREATE TABLE customers ();\n");
    appendFileSync(join(dir, SERVER, "db/schema.ts"), "export const customers = 1;\n");
    appendFileSync(join(dir, SERVER, "roles.ts"), "// Mine.\n");
    edit(dir, `${SERVER}/actions/index.ts`, "  rolesAssign,\n", "  customersList,\n  rolesAssign,\n");
    edit(dir, "apps/server/package.json", '    "pg":', '    "nanoid": "5.0.0",\n    "pg":');
    rmSync(join(dir, "scripts/dev.ts"));
    appendFileSync(join(dir, "docs/OLD.md"), "Mine.\n");
    commit(dir);
    result = mergeUpdate(dir, NEW, makeOld);
    app = join(folder, "edited-updated");
    cpSync(dir, app, { recursive: true });
    run(dir, "reset", "--merge");
    undone = run(dir, "status", "--porcelain");
  });

  void it("says which files clash, which were merged and which were only updated", () => {
    assert.deepEqual(result.conflicts, [`${SERVER}/actions/index.ts`, "docs/OLD.md", "scripts/dev.ts"]);
    assert.deepEqual(result.merged, ["apps/server/package.json", `${SERVER}/db/schema.ts`]);
    assert.ok(result.updated.includes(`${SERVER}/core/log.ts`));
    const text = report(app, "a".repeat(40), NEW, result);
    assert.match(text, /from aaaaaaa to bbbbbbb/);
    assert.match(text, /3 files need you to choose:\n {6}apps\/server\/src\/actions\/index\.ts/);
  });

  void it("shows both versions of a clash, by name", () => {
    const text = read(app, `${SERVER}/actions/index.ts`);
    assert.match(text, /<<<<<<< your app\n.*customersList.*\n[^]*>>>>>>> defect bbbbbbb\n/);
  });

  void it("keeps the owner's changes", () => {
    assert.match(read(app, `${SERVER}/db/schema.ts`), /Add your own tables here[^]*customers = 1/);
    assert.match(read(app, `${SERVER}/roles.ts`), /\/\/ Mine\.\n$/);
    assert.equal(read(app, "README.md"), "Mine.\n");
    assert.match(read(app, "docs/OLD.md"), /Mine/);
    const { dependencies } = JSON.parse(read(app, "apps/server/package.json"));
    assert.equal(dependencies.nanoid, "5.0.0");
    assert.doesNotMatch(dependencies.effect, /^0\.0\.1-/);
  });

  void it("moves Defect's migration and leaves the app's where it is", () => {
    assert.ok(existsSync(join(app, SERVER, "db/migrations/0002_customers.sql")));
    assert.ok(existsSync(join(app, SERVER, "db/migrations/defect/0001_init.sql")));
  });

  void it("can be undone", () => assert.equal(undone, ""));
});

const styles = ["components.json", "src/styles.css", "src/components/ui/button.tsx"].map((path) => `apps/web/${path}`);
/** An older app whose web app differs too, in what a style replaces and in what it does not. */
function makeOldWeb(options: NewOptions): void {
  makeOld(options);
  for (const path of styles) appendFileSync(join(options.dir, path), "\n");
  edit(
    options.dir,
    "apps/web/package.json",
    '"@fontsource-variable/geist": "',
    '"@fontsource-variable/geist": "0.0.1-',
  );
  edit(options.dir, "apps/web/package.json", '"react": "', '"react": "0.0.1-');
}

void describe("updating an app with a style", () => {
  let app = "";
  let result: Updated;
  beforeAll(() => {
    const options: NewOptions = {
      name: "preset",
      dir: join(folder, "preset"),
      web: "tanstack",
      runtime: "node",
      features: [],
    };
    app = options.dir;
    makeOldWeb(options);
    const ran: string[] = [];
    const styled = applyStyle(app, { ...options, preset: "b0" }, (command, args) => {
      ran.push([command, ...args].join(" "));
      if (command === "npx") for (const path of styles) writeFileSync(join(app, path), '{ "iconLibrary": "tabler" }\n');
      return true;
    });
    assert.ok(styled);
    assert.match(ran[0] ?? "", /^npx --yes shadcn@latest init --cwd apps\/web --preset b0 /);
    assert.deepEqual(ran.slice(1), ["pnpm install --no-frozen-lockfile", "pnpm run format"]);
    commit(app);
    result = mergeUpdate(app, NEW, makeOldWeb);
  });

  void it("leaves the style alone, and updates the rest of the web app", () => {
    assert.deepEqual(result.conflicts, []);
    for (const path of styles) assert.equal(read(app, path), '{ "iconLibrary": "tabler" }\n');
    const { dependencies } = JSON.parse(read(app, "apps/web/package.json"));
    assert.equal(dependencies["@fontsource-variable/geist"], undefined);
    assert.equal(dependencies["lucide-react"], undefined);
    assert.doesNotMatch(dependencies.react, /^0\.0\.1-/);
    assert.deepEqual(readManifest(app).features.web, { template: "tanstack", preset: "b0" });
  });

  void it("takes only a code or a name, and only for a web app", () => {
    assert.equal(presetProblem("b4rK7dhwMC", "next"), undefined);
    assert.match(presetProblem("nova", "none") ?? "", /--web none/);
    assert.match(presetProblem("--yes") ?? "", /takes a code/);
  });
});

void describe("updating twice", () => {
  let result: Updated;
  let status = "";
  beforeAll(() => {
    const app = oldApp("twice");
    mergeUpdate(app, NEW, makeOld);
    commit(app);
    result = mergeUpdate(app, NEW, scaffold);
    status = run(app, "status", "--porcelain");
  });

  void it("changes nothing the second time", () => {
    assert.equal(status, "");
    assert.deepEqual([result.updated, result.merged, result.conflicts], [[], [], []]);
  });
});

void describe("what an update needs", () => {
  let app = "";
  beforeAll(() => {
    app = oldApp("dirty");
  });

  void it("does not start with uncommitted changes, or outside a repository", () => {
    writeFileSync(join(app, "new.txt"), "");
    assert.throws(() => mergeUpdate(app, NEW, makeOld), /not committed/);
    rmSync(join(app, ".git"), { recursive: true });
    assert.throws(() => mergeUpdate(app, NEW, makeOld), /not the top folder/);
  });

  void it("comes before adding a feature to an app that is behind", () => {
    const manifest = JSON.parse(read(app, "defect.json"));
    requireCurrent(app);
    writeFileSync(join(app, "defect.json"), JSON.stringify({ ...manifest, version: "a".repeat(40) }));
    assert.throws(() => requireCurrent(app), /not up to date.*\n.* update$/);
  });
});

/** What the app's own check says about the lock after an update, in an app whose owner changed a check. */
function afterUpdate(name: string, record: boolean): { problems: string; merged: string[] } {
  const app = oldApp(name);
  edit(app, CHECK, "\n", "\n// Mine.\n");
  if (record) writeLock(app);
  commit(app);
  const { merged } = mergeUpdate(app, NEW, makeOld);
  const args = ["--import", import.meta.resolve("tsx"), "checks/scripts/check-lock.ts"];
  const { status, stderr } = spawnSync(process.execPath, args, { cwd: app, encoding: "utf8" });
  return { problems: status === 0 ? "" : stderr, merged };
}

void describe("the lock on checks/", () => {
  let recorded: ReturnType<typeof afterUpdate>;
  let unrecorded: ReturnType<typeof afterUpdate>;
  beforeAll(() => {
    recorded = afterUpdate("recorded", true);
    unrecorded = afterUpdate("unrecorded", false);
  });

  void it("fits the merged checks if the owner had recorded the change", () => {
    assert.deepEqual(recorded, { problems: "", merged: [CHECK] });
  });

  void it("still fails for a change nobody recorded, and only for that", () => {
    assert.match(unrecorded.problems, /check-migrations\.ts was changed/);
    assert.equal(unrecorded.problems.match(/was (changed|added|removed)/g)?.length, 1);
  });
});

const pkg = (dependencies: Record<string, string>, more = {}) =>
  `${JSON.stringify({ name: "x", dependencies, ...more }, null, 2)}\n`;

const scripts = (names: string[]) => pkg({}, { scripts: Object.fromEntries(names.map((name) => [name, "x"])) });

void describe("merging package.json", () => {
  void it("leaves git only what Defect changed", () => {
    const ours = pkg({ a: "1", b: "1", mine: "1", z: "1" });
    const result = rebasePackage(pkg({ a: "1", b: "1", z: "1" }), ours, pkg({ a: "2", c: "1", z: "1" }));
    assert.equal(result.base, ours);
    assert.equal(result.theirs, pkg({ a: "2", c: "1", mine: "1", z: "1" }));
  });

  void it("keeps the starting value where both changed an entry", () => {
    const result = rebasePackage(pkg({ a: "1" }), pkg({ a: "2", b: "1" }), pkg({ a: "3" }));
    assert.equal(result.base, pkg({ a: "1", b: "1" }));
    assert.equal(result.theirs, pkg({ a: "3", b: "1" }));
  });

  void it("changes nothing when Defect did not, or when both did the same", () => {
    const ours = '{"name":"x","dependencies":{"a":"2"}}';
    assert.deepEqual(rebasePackage(pkg({ a: "1" }), ours, pkg({ a: "2" })), { base: ours, theirs: ours });
    assert.deepEqual(rebasePackage(pkg({ a: "1" }), ours, pkg({ a: "1" })), { base: ours, theirs: ours });
  });

  void it("puts a new script after the one it follows", () => {
    const result = rebasePackage(
      scripts(["start", "dev"]),
      scripts(["start", "dev", "mine"]),
      scripts(["start", "lint", "dev"]),
    );
    assert.equal(result.theirs, scripts(["start", "lint", "dev", "mine"]));
  });
});
