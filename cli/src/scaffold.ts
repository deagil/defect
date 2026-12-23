import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { appFiles } from "./app-files.js";
import { writeLock } from "./checks-lock.js";
import { addFeature, removeFeature, writeManifest } from "./change-feature.js";
import { findFeature, serverFeatures, sharedFeatures, withRequired } from "./features/index.js";
import { editPackage } from "./package-json.js";
import { INSIDE_DEFECT, isInDefect, repoRoot } from "./place.js";
import type { AppManifest } from "./features/feature.js";
import type { NewOptions } from "./index.js";
import { applyTenancy } from "./tenancy.js";
import { currentVersion } from "./versions.js";
import { writeWebOnlyDocs } from "./web-only.js";

const SKIP = new Set(["node_modules", "dist", ".next", ".output", ".tanstack"]);
const TEMPLATE_NAME = "defect-app";

function copy(from: string, to: string): void {
  cpSync(join(repoRoot, from), to, { recursive: true, filter: (source) => !SKIP.has(basename(source)) });
}

function replaceName(path: string, name: string): void {
  writeFileSync(path, readFileSync(path, "utf8").replaceAll(TEMPLATE_NAME, name));
}

const bunScripts: Record<string, string> = {
  dev: "bun --watch src/index.ts",
  start: "bun src/index.ts",
  "spec:generate": "bun src/core/generate.ts",
  "db:migrate": "bun src/db/migrate.ts",
  grant: "bun src/grant.ts",
  typecheck: "bun check",
  test: "bun test tests/unit",
  "test:integration": "bun test tests/integration",
};

function writeServer(target: string, options: NewOptions): void {
  const server = join(target, "apps/server");
  copy("backends/effect", server);
  // The backend keeps generated files for both kinds of app: src/generated/ is the single-tenant one.
  const generated = join(server, "multi-tenant/generated");
  if (options.multiTenant) cpSync(generated, join(server, "src/generated"), { recursive: true });
  rmSync(join(server, "multi-tenant"), { recursive: true });
  // The other way round for the few source files that cannot hold a region for each kind, such as JSON.
  if (!options.multiTenant) cpSync(join(server, "single-tenant/src"), join(server, "src"), { recursive: true });
  rmSync(join(server, "single-tenant"), { recursive: true });
  editPackage(join(server, "package.json"), (manifest) => {
    manifest.name = `@${options.name}/server`;
    if (options.runtime === "bun") {
      manifest.scripts = { ...manifest.scripts, ...bunScripts };
      delete manifest.devDependencies?.tsx;
      delete manifest.devDependencies?.tsrs;
    }
  });
  replaceName(join(server, "src/app-info.ts"), options.name);
  for (const file of readdirSync(join(server, "src/generated")))
    replaceName(join(server, "src/generated", file), options.name);
}

export function scaffold(options: NewOptions): void {
  const target = resolve(options.dir);
  if (isInDefect(target)) throw new Error(INSIDE_DEFECT);
  if (existsSync(target)) throw new Error(`${target} already exists`);

  const { webOnly = false } = options;
  if (webOnly && options.web === "none") throw new Error("An app that is only a web app needs one");
  copy("checks", join(target, "checks"));
  if (webOnly) {
    writeWebOnlyDocs(target);
  } else {
    writeServer(target, options);
    // VISION.md explains why Defect exists, so it stays in the Defect repository.
    copy("AGENTS.md", join(target, "AGENTS.md"));
    copy("docs/SPEC.md", join(target, "docs/SPEC.md"));
    for (const skill of ["defect-core", "fast-ci-checks", "backend-effect"])
      copy(join(".agents/skills", skill), join(target, ".agents/skills", skill));
  }

  for (const [path, contents] of Object.entries(appFiles(options))) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    writeFileSync(join(target, path), contents);
  }

  applyTenancy(target, options.multiTenant ?? false, [
    "apps/server/src",
    "apps/server/tests",
    "checks",
    "docs",
    ".agents",
    "AGENTS.md",
  ]);

  // The backend was copied whole, so the app starts with every server feature. Features are then
  // removed and added the way `defect remove` and `defect add` do it, so there is one mechanism.
  const everyServerFeature = (webOnly ? [] : serverFeatures()).map((feature) => feature.name);
  const version = currentVersion();
  const manifest: AppManifest = {
    name: options.name,
    ...(version ? { version } : {}),
    runtime: options.runtime,
    features: Object.fromEntries(everyServerFeature.map((name) => [name, {}])),
    ...(options.multiTenant ? { multiTenant: true } : {}),
    ...(webOnly ? { webOnly } : {}),
  };
  // Their part in the web app has no place to go yet, so they are added again once it is there.
  const shared = (webOnly ? [] : sharedFeatures({ app: target, manifest, options: {} })).map(({ name }) => name);
  writeManifest(target, {
    ...manifest,
    features: { ...manifest.features, ...Object.fromEntries(shared.map((name) => [name, {}])) },
  });
  for (const name of shared) removeFeature(target, name);
  // What requires a feature goes before it.
  const wanted = withRequired(options.features);
  for (const name of withRequired(everyServerFeature).toReversed()) {
    if (!wanted.includes(name)) removeFeature(target, name);
  }
  if (options.web !== "none") {
    addFeature(target, "web", { template: options.web, ...(options.style ? { style: options.style } : {}) });
  }
  for (const name of wanted) if (findFeature(name).template) addFeature(target, name);
  writeLock(target);

  // The settings are the server's.
  if (!webOnly) {
    const env = readFileSync(join(target, ".env.example"), "utf8");
    const secret = randomBytes(32).toString("base64url");
    const filled = env.replace("BETTER_AUTH_SECRET=", `BETTER_AUTH_SECRET=${secret}`);
    writeFileSync(join(target, ".env"), filled, { mode: 0o600 });
  }

  if (spawnSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: target }).status !== 0) {
    console.warn("git init failed. Run it yourself before installing, so that the hooks are set up.");
  }
}
