// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { addFeature, readManifest, removeFeature } from "../src/change-feature.js";
import { features } from "../src/features/index.js";
import type { NewOptions } from "../src/index.js";
import { repoRoot } from "../src/place.js";
import { scaffold } from "../src/scaffold.js";

const folder = mkdtempSync(join(tmpdir(), "defect-web-only-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const filesOf = (app: string) =>
  readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.includes("/.git/"));

for (const web of ["tanstack", "next"] as const) {
  void describe(`an app that is only a ${web} web app`, () => {
    const app = join(folder, web);
    before(() => {
      const options: NewOptions = { name: "site", dir: app, web, runtime: "bun", webOnly: true, features: [] };
      scaffold(options);
    });

    void it("has nothing of the server", () => {
      assert.equal(readManifest(app).webOnly, true);
      for (const path of ["apps/server", "compose.yaml", ".env", ".env.example", "scripts/dev.ts"]) {
        assert.equal(existsSync(join(app, path)), false, path);
      }
      for (const path of filesOf(join(app, "apps"))) {
        assert.doesNotMatch(readFileSync(path, "utf8"), /site\/server|better-auth|lib\/(api|auth)"|sign-in/, path);
      }
      const { scripts }: { scripts: Record<string, string> } = JSON.parse(
        readFileSync(join(app, "package.json"), "utf8"),
      );
      assert.equal(scripts.dev, "bun run --cwd apps/web dev");
      assert.equal("spec:generate" in scripts, false);
    });

    void it("leaves no mark of the template or of the choices in its files", () => {
      for (const path of filesOf(app)) {
        assert.doesNotMatch(readFileSync(path, "utf8"), /defect-app|<!-- |defect:(end )?(multi|single)-tenant/, path);
      }
    });

    void it("comes with how to use a flow, as every web app does", () => {
      assert.match(readFileSync(join(app, "docs/SPEC.md"), "utf8"), /^## Stepped flows\n[^]*\n## Updates/m);
      assert.ok(filesOf(app).some((path) => path.endsWith("components/flow/flow.tsx")));
    });

    void it("refuses every feature, and changes nothing", () => {
      const was = filesOf(app);
      for (const { name } of features.filter((feature) => feature.name !== "web")) {
        assert.throws(() => addFeature(app, name), /needs a server/, name);
      }
      assert.throws(() => removeFeature(app, "web"), /nothing is left/);
      assert.deepEqual(filesOf(app), was);
    });
  });
}

void describe("--web-only with anything about a server", () => {
  const program = ["--import", import.meta.resolve("tsx"), join(repoRoot, "cli/src/index.ts")];
  let answers: { status: number | null; stderr: string }[] = [];
  before(() => {
    answers = [["--web", "none"], ["--with", "email"], ["--without", "docs"], ["--multi-tenant"]].map((more) =>
      spawnSync(process.execPath, [...program, "new", "--yes", "--name", "none", "--web-only", ...more], {
        cwd: folder,
        encoding: "utf8",
      }),
    );
  });

  void it("is refused, and makes nothing", () => {
    assert.equal(answers.length, 4);
    for (const { status, stderr } of answers) {
      assert.equal(status, 1);
      assert.match(stderr, /--web-only (makes only|leaves it out)/);
    }
    assert.equal(existsSync(join(folder, "none")), false);
  });
});
