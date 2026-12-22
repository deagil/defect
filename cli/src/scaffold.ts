import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { appFiles } from "./app-files.js";
import { writeLock } from "./checks-lock.js";
import { composeUrl } from "./database.js";
import { addFeature, features, removeFeature, writeManifest } from "./features.js";
import { INSIDE_DSTACK, isInDstack, repoRoot } from "./place.js";
import type { NewOptions } from "./index.js";
import { applyTenancy } from "./tenancy.js";

const SKIP = new Set(["node_modules", "dist", ".next", ".output", ".tanstack"]);
const TEMPLATE_NAME = "dstack-app";

type Manifest = {
  name: string;
  scripts: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function copy(from: string, to: string): void {
  cpSync(join(repoRoot, from), to, { recursive: true, filter: (source) => !SKIP.has(basename(source)) });
}

function editManifest(path: string, edit: (manifest: Manifest) => void): void {
  const manifest: Manifest = JSON.parse(readFileSync(path, "utf8"));
  edit(manifest);
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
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
  editManifest(join(server, "package.json"), (manifest) => {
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
  if (isInDstack(target)) throw new Error(INSIDE_DSTACK);
  if (existsSync(target)) throw new Error(`${target} already exists`);

  writeServer(target, options);
  copy("checks", join(target, "checks"));
  // VISION.md explains why dstack exists, so it stays in the dstack repository.
  copy("AGENTS.md", join(target, "AGENTS.md"));
  copy("docs/SPEC.md", join(target, "docs/SPEC.md"));
  for (const skill of ["dstack-core", "fast-ci-checks", "backend-effect"])
    copy(join(".agents/skills", skill), join(target, ".agents/skills", skill));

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
  // removed and added the way `dstack remove` and `dstack add` do it, so there is one mechanism.
  const serverFeatures = features.filter((feature) => feature.name !== "web").map((feature) => feature.name);
  writeManifest(target, {
    name: options.name,
    runtime: options.runtime,
    features: Object.fromEntries(serverFeatures.map((name) => [name, {}])),
    ...(options.multiTenant ? { multiTenant: true } : {}),
  });
  for (const name of serverFeatures) if (!options.features.includes(name)) removeFeature(target, name);
  if (options.web !== "none") addFeature(target, "web", { template: options.web });
  writeLock(target);

  const env = readFileSync(join(target, ".env.example"), "utf8");
  const secret = randomBytes(32).toString("base64url");
  const filled = env
    .replace("BETTER_AUTH_SECRET=", `BETTER_AUTH_SECRET=${secret}`)
    .replace(composeUrl(options.name), options.databaseUrl ?? composeUrl(options.name));
  writeFileSync(join(target, ".env"), filled, { mode: 0o600 });

  if (spawnSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: target }).status !== 0) {
    console.warn("git init failed. Run it yourself before installing, so that the hooks are set up.");
  }
}
