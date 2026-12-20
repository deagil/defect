// Some files must be the same in several places. This copies each one from its single source:
//   - the parts of backends/classic that are not specific to it, into backends/effect
//   - backends/classic, checks/ and the docs, into examples/minimal
// With --check it changes nothing and fails if anything differs.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { appFiles } from "../cli/src/app-files.js";

const root = join(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const differences: string[] = [];

function files(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true, encoding: "utf8" })
    .map((name) => join(path, name))
    .filter((name) => statSync(name).isFile() && !name.includes("node_modules"));
}

function put(path: string, contents: Buffer): void {
  if (existsSync(path) && readFileSync(path).equals(contents)) return;
  differences.push(relative(root, path));
  if (check) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

/** Makes `to` match `from`, removing extra files. Paths starting with an `owned` prefix are left alone. */
function mirror(from: string, to: string, owned: string[] = []): void {
  const source = join(root, from);
  const target = join(root, to);
  const isOwned = (path: string) => owned.some((prefix) => relative(root, path).startsWith(prefix));
  const wanted = files(source).map((file) => ({ file, path: join(target, relative(source, file)) }));
  for (const { file, path } of wanted) if (!isOwned(path)) put(path, readFileSync(file));
  for (const path of files(target)) {
    if (isOwned(path) || wanted.some((entry) => entry.path === path)) continue;
    differences.push(relative(root, path));
    if (!check) rmSync(path);
  }
}

const sharedByBackends = [
  "src/app-info.ts",
  "src/core/generate-client.ts",
  "src/core/generate.ts",
  "src/core/json.ts",
  "src/core/result.ts",
  "src/db/migrate.ts",
  "src/db/migrations",
  "src/db/platform-schema.ts",
  "src/db/schema.ts",
  "src/env.ts",
  "src/integrations",
  "src/surfaces/actor.ts",
  "src/surfaces/webhook-source.ts",
  "src/surfaces/webhook-sources.ts",
  "tests/integration/migrations.test.ts",
  "tests/integration/server.test.ts",
  "tests/support/database.ts",
  "tests/support/server.ts",
  "tests/unit/env.test.ts",
  "tests/unit/generate-client.test.ts",
  "vitest.config.ts",
];
for (const path of sharedByBackends) mirror(`backends/classic/${path}`, `backends/effect/${path}`);

const example = "examples/minimal";
const ownedByExample = [
  "src/actions/index.ts",
  "src/actions/invoices.",
  "src/db/schema.ts",
  "src/db/migrations/0002_",
  "src/generated/",
  "src/integrations/payments.ts",
  "src/workflows/index.ts",
  "src/workflows/invoice-",
  "src/workflows/histories/invoice-",
  "tests/integration/invoices.",
  "tests/support/payments-provider.ts",
].map((path) => `${example}/packages/api/${path}`);

for (const path of ["src", "tests", "tsconfig.json", "vitest.config.ts"]) {
  mirror(`backends/classic/${path}`, `${example}/packages/api/${path}`, ownedByExample);
}
const copied = [
  "checks",
  "AGENTS.md",
  "SPEC.md",
  "VISION.md",
  ".agents/skills/dstack-core",
  ".agents/skills/fast-ci-checks",
  ".agents/skills/backend-classic-dbos",
];
for (const path of copied) mirror(path, `${example}/${path}`);

const rendered = appFiles({ name: "dstack-minimal", dir: example, backend: "classic", web: "none", runtime: "node" });
for (const [name, contents] of Object.entries(rendered)) {
  // The example is installed as part of this repository, so it has no workspace file of its own.
  if (name !== "pnpm-workspace.yaml" && name !== "README.md") put(join(root, example, name), Buffer.from(contents));
}

if (check && differences.length > 0) {
  console.error(`These copies are out of date. Change the source, then run pnpm sync.\n  ${differences.join("\n  ")}`);
  process.exit(1);
}
console.log(check ? "all copies match" : `${differences.length} files updated`);
