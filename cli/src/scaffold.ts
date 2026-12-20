import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NewOptions } from "./index.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function copyDir(from: string, to: string): void {
  cpSync(from, to, { recursive: true });
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function apiScripts(runtime: NewOptions["runtime"], backend: NewOptions["backend"]) {
  if (runtime === "bun") {
    return {
      dev: "bun src/index.ts",
      start: "bun src/index.ts",
      "spec:generate": "bun src/core/generate.ts",
      "db:migrate": "bun src/db/migrate.ts",
      typecheck: "bunx tsc --noEmit",
      lint: "bunx oxlint --type-aware src",
      fmt: "bunx oxfmt src",
      test: "bun test",
      check: "bun run typecheck && bun run lint && bun test",
      ...(backend === "effect" ? { "effect:check": "bunx effect-tsgo diagnostics --project tsconfig.json --strict" } : {}),
    };
  }
  return {
    dev: "tsx src/index.ts",
    start: "tsx src/index.ts",
    "spec:generate": "tsx src/core/generate.ts",
    "db:migrate": "tsx src/db/migrate.ts",
    typecheck: "tsrs --noEmit",
    lint: "oxlint --type-aware src",
    fmt: "oxfmt src",
    test: "vitest run",
    check: "pnpm typecheck && pnpm lint && pnpm test",
    ...(backend === "effect" ? { "effect:check": "effect-tsgo diagnostics --project tsconfig.json --strict" } : {}),
  };
}

export async function scaffold(options: NewOptions): Promise<void> {
  const target = resolve(options.dir);
  if (existsSync(target)) {
    throw new Error(`${target} already exists`);
  }
  mkdirSync(join(target, "packages/api"), { recursive: true });
  mkdirSync(join(target, ".agents/skills"), { recursive: true });

  copyDir(join(repoRoot, "backends", options.backend), join(target, "packages/api"));
  copyDir(join(repoRoot, "checks"), join(target, "checks"));
  copyDir(join(repoRoot, ".agents/skills/dstack-core"), join(target, ".agents/skills/dstack-core"));
  copyDir(join(repoRoot, ".agents/skills/fast-ci-checks"), join(target, ".agents/skills/fast-ci-checks"));
  if (options.backend === "classic") {
    copyDir(join(repoRoot, ".agents/skills/backend-classic-dbos"), join(target, ".agents/skills/backend-classic-dbos"));
  } else {
    copyDir(join(repoRoot, ".agents/skills/backend-effect"), join(target, ".agents/skills/backend-effect"));
  }
  if (options.web !== "none") {
    copyDir(join(repoRoot, ".agents/skills/frontend-web"), join(target, ".agents/skills/frontend-web"));
    const webTemplate = options.web === "tanstack" ? "web-tanstack" : "web-next";
    copyDir(join(repoRoot, "cli/templates", webTemplate), join(target, "packages/web"));
  }

  writeFileSync(join(target, "AGENTS.md"), readFileSync(join(repoRoot, "AGENTS.md"), "utf8"));
  writeFileSync(join(target, "SPEC.md"), readFileSync(join(repoRoot, "SPEC.md"), "utf8"));
  writeFileSync(join(target, "VISION.md"), readFileSync(join(repoRoot, "VISION.md"), "utf8"));

  const apiPackagePath = join(target, "packages/api/package.json");
  const apiPackage = JSON.parse(readFileSync(apiPackagePath, "utf8")) as {
    name: string;
    scripts: Record<string, string>;
  };
  apiPackage.name = `@${options.name}/api`;
  apiPackage.scripts = apiScripts(options.runtime, options.backend);
  const apiDev = (apiPackage as { devDependencies?: Record<string, string> }).devDependencies ?? {};
  apiDev["oxlint-tsgolint"] = "7.1.2000";
  if (options.runtime === "node") apiDev.tsrs = "7.1.0";
  (apiPackage as { devDependencies?: Record<string, string> }).devDependencies = apiDev;
  writeJson(apiPackagePath, apiPackage);

  const qualityFast =
    options.runtime === "bun"
      ? "bun checks/scripts/check-structure.ts && bun checks/scripts/check-determinism.ts && bun checks/scripts/check-migrations.ts && bun checks/scripts/check-dbos-patch.ts && bun packages/api/src/core/generate.ts && bun checks/scripts/check-contracts.ts && bun test packages/api"
      : "tsx checks/scripts/check-structure.ts && tsx checks/scripts/check-determinism.ts && tsx checks/scripts/check-migrations.ts && tsx checks/scripts/check-dbos-patch.ts && tsx packages/api/src/core/generate.ts && tsx checks/scripts/check-contracts.ts && pnpm --filter @APP/api test";

  writeFileSync(
    join(target, "pnpm-workspace.yaml"),
    options.web === "none" ? "packages:\n  - packages/api\n" : "packages:\n  - packages/api\n  - packages/web\n",
  );

  writeJson(join(target, "package.json"), {
    name: options.name,
    private: true,
    type: "module",
    packageManager: options.runtime === "bun" ? undefined : "pnpm@10.33.4",
    scripts: {
      "quality:fast": qualityFast.replace("@APP/api", `@${options.name}/api`),
      "quality:full":
        options.runtime === "bun"
          ? "bun run quality:fast && bun packages/api/src/db/migrate.ts"
          : "pnpm quality:fast && pnpm --filter @" + options.name + "/api db:migrate",
      "spec:generate":
        options.runtime === "bun" ? "bun packages/api/src/core/generate.ts" : "pnpm --filter @" + options.name + "/api spec:generate",
    },
    devDependencies: {
      oxlint: "1.98.0",
      oxfmt: "0.83.0",
      "@interfere/landmines": "0.4.0",
      "dependency-cruiser": "18.9.1",
      knip: "6.57.0",
      lefthook: "2.3.3",
      tsx: "4.21.0",
      typescript: "7.1.2",
      ...(options.runtime === "node" ? { tsrs: "7.1.0" } : {}),
    },
  });

  writeFileSync(
    join(target, ".env.example"),
    "DATABASE_URL=postgres://dstack:dstack@127.0.0.1:5432/dstack\nDSTACK_RUNTIME=" + options.runtime + "\nDSTACK_BACKEND=" + options.backend + "\n",
  );
  writeFileSync(
    join(target, "README.md"),
    `# ${options.name}\n\nGenerated by dstack new.\n\n- backend: ${options.backend}\n- web: ${options.web}\n- runtime: ${options.runtime}\n`,
  );
}
