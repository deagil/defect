import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appFiles } from "./app-files.js";
import type { NewOptions } from "./index.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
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
  typecheck: "tsc --noEmit",
  test: "bun test tests/unit",
  "test:integration": "bun test tests/integration",
};

function writeApi(target: string, options: NewOptions): void {
  const api = join(target, "packages/api");
  copy(join("backends", options.backend), api);
  editManifest(join(api, "package.json"), (manifest) => {
    manifest.name = `@${options.name}/api`;
    if (options.runtime === "bun") {
      manifest.scripts = { ...manifest.scripts, ...bunScripts };
      delete manifest.devDependencies?.tsx;
    }
  });
  replaceName(join(api, "src/app-info.ts"), options.name);
  for (const file of readdirSync(join(api, "src/generated")))
    replaceName(join(api, "src/generated", file), options.name);
}

function writeWeb(target: string, options: NewOptions): void {
  if (options.web === "none") return;
  const web = join(target, "packages/web");
  copy(join("cli/templates", `web-${options.web}`), web);
  editManifest(join(web, "package.json"), (manifest) => {
    manifest.name = `@${options.name}/web`;
    manifest.dependencies = { [`@${options.name}/api`]: "workspace:*", ...manifest.dependencies };
  });
  const sources = readdirSync(web, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.(ts|tsx|css|json)$/.test(file),
  );
  for (const file of sources) replaceName(join(web, file), options.name);
}

export function scaffold(options: NewOptions): void {
  const target = resolve(options.dir);
  if (existsSync(target)) throw new Error(`${target} already exists`);

  writeApi(target, options);
  writeWeb(target, options);
  copy("checks", join(target, "checks"));
  for (const file of ["AGENTS.md", "SPEC.md", "VISION.md"]) copy(file, join(target, file));
  const skills = [
    "dstack-core",
    "fast-ci-checks",
    options.backend === "classic" ? "backend-classic-dbos" : "backend-effect",
    ...(options.web === "none" ? [] : ["frontend-web"]),
  ];
  for (const skill of skills) copy(join(".agents/skills", skill), join(target, ".agents/skills", skill));

  for (const [path, contents] of Object.entries(appFiles(options))) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    writeFileSync(join(target, path), contents);
  }
  const env = readFileSync(join(target, ".env.example"), "utf8");
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(join(target, ".env"), env.replace("BETTER_AUTH_SECRET=", `BETTER_AUTH_SECRET=${secret}`), {
    mode: 0o600,
  });

  if (spawnSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: target }).status !== 0) {
    console.warn("git init failed. Run it yourself before installing, so that the hooks are set up.");
  }
}
