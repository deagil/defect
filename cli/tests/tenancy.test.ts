// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, before, describe, it } from "node:test";
import { addFeature, readManifest, removeFeature, repoRoot } from "../src/features.js";
import { scaffold } from "../src/scaffold.js";
import { MULTI_TENANT_FILES, resolveTenancy } from "../src/tenancy.js";

const folder = mkdtempSync(join(tmpdir(), "dstack-tenancy-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const make = (name: string, multiTenant: boolean, backend: "classic" | "effect" = "classic") => {
  const dir = join(folder, name);
  const features = ["mcp", "docs", "workflows", "otel", "passkeys"];
  scaffold({ name, dir, backend, web: "none", runtime: "node", features, multiTenant });
  return dir;
};

/** Every line in the app that matches, as `file: line`. */
const search = (app: string, pattern: RegExp) =>
  readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.parentPath.includes("/.git"))
    .flatMap((entry) => {
      const path = join(entry.parentPath, entry.name);
      const lines = readFileSync(path, "utf8").split("\n");
      return lines.filter((line) => pattern.test(line)).map((line) => `${relative(app, path)}: ${line.trim()}`);
    });

void describe("resolveTenancy", () => {
  const source = [
    "a",
    "",
    "  // dstack:multi-tenant",
    "  const x = byOrg();",
    "  // dstack:end multi-tenant",
    "",
    "  // dstack:single-tenant",
    "  // const x = all();",
    "  //   .more();",
    "  // dstack:end single-tenant",
    "}",
  ].join("\n");

  void it("keeps one choice and leaves no trace of the other", () => {
    assert.equal(resolveTenancy(source, true, "f.ts"), ["a", "", "  const x = byOrg();", "}"].join("\n"));
    assert.equal(
      resolveTenancy(source, false, "f.ts"),
      ["a", "", "  const x = all();", "    .more();", "}"].join("\n"),
    );
  });

  void it("reads SQL and Markdown markers", () => {
    const sql = "-- dstack:single-tenant\n-- PRIMARY KEY (id)\n-- dstack:end single-tenant";
    assert.equal(resolveTenancy(sql, false, "f.sql"), "PRIMARY KEY (id)");
    const md = "<!-- dstack:single-tenant -->\n- one\n<!-- dstack:end single-tenant -->";
    assert.equal(resolveTenancy(md, false, "f.md"), "- one");
  });

  void it("refuses markers that do not match, and single-tenant code that is not a comment", () => {
    assert.throws(() => resolveTenancy("// dstack:multi-tenant\nx", true, "f.ts"), /never closed/);
    assert.throws(
      () => resolveTenancy("x // dstack:multi-tenant\n// dstack:end multi-tenant", true, "f.ts"),
      /without/,
    );
    const bare = "// dstack:single-tenant\nconst x = 1;\n// dstack:end single-tenant";
    assert.throws(() => resolveTenancy(bare, false, "f.ts"), /f\.ts:2: .* written as comments/);
  });
});

void describe("dstack new --multi-tenant", () => {
  for (const backend of ["classic", "effect"] as const) {
    void it(`leaves nothing of it in a single-tenant ${backend} app`, () => {
      const app = make(`single-${backend}`, false, backend);
      assert.deepEqual(search(app, /org_?id|organi[sz]ation|tenan(t|cy)/i), []);
      assert.equal(existsSync(join(app, "apps/server/multi-tenant")), false);
    });

    void it(`leaves no markers in a multi-tenant ${backend} app, also after a feature is taken out and back`, () => {
      const app = make(`multi-${backend}`, true, backend);
      assert.equal(readManifest(app).multiTenant, true);
      for (const path of MULTI_TENANT_FILES) assert.ok(existsSync(join(app, path)), path);
      const made = search(app, /org_?id/i);
      for (const feature of ["mcp", "workflows"]) removeFeature(app, feature);
      for (const feature of ["mcp", "workflows"]) addFeature(app, feature);
      assert.deepEqual(search(app, /org_?id/i).toSorted(), made.toSorted());
      assert.deepEqual(search(app, /dstack:(end )?(multi|single)-tenant/), []);
    });
  }
});

void describe("check-tenancy", () => {
  type Outcome = { status: number | null; stderr: string };
  let asMade: Outcome;
  let withLooseTables: Outcome;

  before(() => {
    const app = make("checked", true);
    const server = join(app, "apps/server");
    // The packages of the backend the app was made from, in place of an install.
    symlinkSync(join(repoRoot, "backends/classic/node_modules"), join(server, "node_modules"));
    const check = () => {
      const flags = ["--import", import.meta.resolve("tsx"), "checks/scripts/check-tenancy.ts"];
      const { status, stderr } = spawnSync(process.execPath, flags, { cwd: app, encoding: "utf8" });
      return { status, stderr };
    };
    asMade = check();
    appendFileSync(
      join(server, "src/db/schema.ts"),
      `
import { pgTable, text, unique, uniqueIndex } from "drizzle-orm/pg-core";
const id = () => text("id").primaryKey();
const orgId = () => text("org_id").notNull();
export const loose = pgTable("loose", { id: id() });
export const optional = pgTable("optional", { id: id(), orgId: text("org_id") });
export const slugs = pgTable("slugs", { id: id(), orgId: orgId(), slug: text("slug").unique() });
export const names = pgTable("names", { id: id(), orgId: orgId(), name: text("name") }, (t) => [uniqueIndex("n").on(t.name)]);
export const fine = pgTable("fine", { id: id(), orgId: orgId(), name: text("name") }, (t) => [unique().on(t.orgId, t.name)]);
`,
    );
    withLooseTables = check();
  });

  void it("passes for a new app", () => {
    assert.equal(asMade.status, 0, asMade.stderr);
  });

  void it("fails for a table that is not kept apart", () => {
    const { status, stderr } = withLooseTables;
    assert.equal(status, 1);
    assert.match(stderr, /loose needs a required org_id/);
    assert.match(stderr, /optional needs a required org_id/);
    assert.match(stderr, /slugs: the unique constraint on slug covers every organisation/);
    assert.match(stderr, /names: the unique index on name covers every organisation/);
    assert.doesNotMatch(stderr, /fine/);
  });
});
