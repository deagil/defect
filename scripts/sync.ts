// Some files must be the same in several places. This copies each one from its single source:
//   - the parts of backends/classic that are not specific to it, into backends/effect
//   - each backend, checks/ and the docs, into that backend's example
//   - the invoice tests and tables, from examples/minimal into examples/effect
// With --check it changes nothing and fails if anything differs.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { appFiles } from "../cli/src/app-files.js";
import { LOCK_FILE, lockText } from "../cli/src/checks-lock.js";
import type { Backend } from "../cli/src/index.js";
import { MULTI_TENANT_FILES, resolveTenancy } from "../cli/src/tenancy.js";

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

/** What a file is in an example. Examples are single-tenant, as most apps are. */
function inExample(path: string, contents: Buffer): Buffer {
  if (!/\.(ts|tsx|sql|md)$/.test(path)) return contents;
  return Buffer.from(resolveTenancy(contents.toString(), false, relative(root, path)));
}

/** Makes `to` match `from`, removing extra files. Paths starting with an `owned` prefix are left alone. */
function mirror(from: string, to: string, owned: string[] = []): void {
  const source = join(root, from);
  const target = join(root, to);
  const isOwned = (path: string) => owned.some((prefix) => relative(root, path).startsWith(prefix));
  const example = to.startsWith("examples/") ? join(root, ...to.split("/").slice(0, 2)) : undefined;
  const wanted = files(source)
    .map((file) => ({ file, path: join(target, relative(source, file)) }))
    .filter(({ path }) => !example || !MULTI_TENANT_FILES.includes(relative(example, path)));
  for (const { file, path } of wanted) {
    if (isOwned(path)) continue;
    const contents = readFileSync(file);
    put(path, example ? inExample(path, contents) : contents);
  }
  for (const path of files(target)) {
    if (isOwned(path) || wanted.some((entry) => entry.path === path)) continue;
    differences.push(relative(root, path));
    if (!check) rmSync(path);
  }
}

const sharedByBackends = [
  "src/app-info.ts",
  "src/core/access.ts",
  "src/core/generate-client.ts",
  "src/core/generate.ts",
  "src/core/errors.ts",
  "src/core/json.ts",
  "src/core/log.ts",
  "src/core/result.ts",
  "src/core/sensitive.ts",
  "src/core/tenancy.ts",
  "src/db/migrate.ts",
  "src/db/migrations",
  "src/db/platform-schema.ts",
  "src/db/schema.ts",
  "src/env.ts",
  "src/grant.ts",
  "src/roles.ts",
  "src/integrations",
  "src/surfaces/actor.ts",
  "src/surfaces/docs-page.ts",
  "src/surfaces/mcp-auth.ts",
  "src/surfaces/webhook-source.ts",
  "src/surfaces/webhook-sources.ts",
  "tests/integration/mcp-oauth.test.ts",
  "tests/integration/passkeys.test.ts",
  "tests/integration/roles.test.ts",
  "tests/integration/migrations.test.ts",
  "tests/integration/server.test.ts",
  "tests/integration/tenancy.test.ts",
  "tests/support/access.ts",
  "tests/support/database.ts",
  "tests/support/server.ts",
  "tests/support/webauthn.ts",
  "tests/unit/env.test.ts",
  "tests/unit/generate-client.test.ts",
  "vitest.config.ts",
];
for (const path of sharedByBackends) mirror(`backends/classic/${path}`, `backends/effect/${path}`);

/** An example is an app made from one backend, plus these files of its own. */
const invoiceFiles = [
  "src/actions/index.ts",
  "src/actions/invoices.",
  "src/db/schema.ts",
  "src/db/migrations/0002_",
  "src/db/migrations/0003_",
  "src/generated/",
  "src/integrations/payments.ts",
  "src/workflows/index.ts",
  "src/workflows/invoice-",
  "src/workflows/histories/invoice-",
  "tests/integration/invoices.",
  "tests/support/payments-provider.ts",
  "tests/support/payout-steps.ts",
  "tests/support/until.ts",
];

function syncExample(example: string, backend: Backend, name: string, skill: string): void {
  // Examples keep every server feature, so they test all of the backend's code.
  const features = ["docs", "mcp", "otel", "passkeys", "workflows"];
  const owned = invoiceFiles.map((path) => `${example}/apps/server/${path}`);
  for (const path of ["src", "tests", "tsconfig.json", "vitest.config.ts"]) {
    mirror(`backends/${backend}/${path}`, `${example}/apps/server/${path}`, owned);
  }
  const skills = ["dstack-core", "fast-ci-checks", skill].map((folder) => `.agents/skills/${folder}`);
  mirror("checks", `${example}/checks`, [`${example}/${LOCK_FILE}`]);
  for (const path of ["AGENTS.md", "docs/SPEC.md", ...skills]) mirror(path, `${example}/${path}`);
  // The example's checks/ was copied just above, so its own fingerprints are its lock.
  put(join(root, example, LOCK_FILE), Buffer.from(lockText(join(root, example))));
  const manifest = { name, backend, runtime: "node", features: Object.fromEntries(features.map((f) => [f, {}])) };
  put(join(root, example, "dstack.json"), Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));

  const rendered = appFiles({ name, dir: example, backend, web: "none", runtime: "node", features });
  for (const [path, contents] of Object.entries(rendered)) {
    // Examples are installed as part of this repository, so they have no workspace file of their own.
    if (path !== "pnpm-workspace.yaml" && path !== "README.md") put(join(root, example, path), Buffer.from(contents));
  }
}

syncExample("examples/minimal", "classic", "dstack-minimal", "backend-classic-dbos");
syncExample("examples/effect", "effect", "dstack-effect", "backend-effect");

// Both examples must behave the same, so they share the database and the tests. For now the Effect
// example handles more payment problems. When the classic one does too, share these again:
// src/actions/index.ts, src/db/schema.ts, src/db/migrations/0003_invoice_problems.sql,
// tests/integration/invoices.test.ts and tests/support/payments-provider.ts.
for (const path of ["src/db/migrations/0002_invoices.sql", "tests/support/until.ts"]) {
  mirror(`examples/minimal/apps/server/${path}`, `examples/effect/apps/server/${path}`);
}

if (check && differences.length > 0) {
  console.error(`These copies are out of date. Change the source, then run pnpm sync.\n  ${differences.join("\n  ")}`);
  process.exit(1);
}
console.log(check ? "all copies match" : `${differences.length} files updated`);
