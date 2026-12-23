// Some files must be the same in several places. This copies each one from its single source:
//   - backends/effect, checks/, the docs and the skills, into examples/effect
// With --check it changes nothing and fails if anything differs.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { appFiles, ENV_FILE } from "../cli/src/app-files.js";
import { LOCK_FILE, lockText } from "../cli/src/checks-lock.js";
import type { Context } from "../cli/src/features/feature.js";
import { serverFeatures, sharedFeatures } from "../cli/src/features/index.js";
import { switchOff } from "../cli/src/regions.js";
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

/** The example has no web app, so it leaves out the features that need one. */
const context: Context = {
  app: "",
  manifest: { name: "defect-effect", runtime: "node", features: {} },
  options: {},
};
const leftOut = sharedFeatures(context);
const leftOutFiles = leftOut.flatMap((feature) => feature.files(context)).map(({ to }) => to);
/** A feature can also own a whole folder, such as the one with its migrations. */
const isLeftOut = (path: string) => leftOutFiles.some((owned) => path === owned || path.startsWith(`${owned}/`));

/** What a file is in an example. The example is single-tenant, as most apps are. */
function inExample(path: string, contents: Buffer): Buffer {
  if (!/\.(ts|tsx|sql|md)$/.test(path)) return contents;
  const text = resolveTenancy(contents.toString(), false, relative(root, path));
  return Buffer.from(leftOut.reduce((all, { name }) => switchOff(all, name, relative(root, path)), text));
}

/** Makes `to` match `from`, removing extra files. Paths starting with an `owned` prefix are left alone. */
function mirror(from: string, to: string, owned: string[] = []): void {
  const source = join(root, from);
  const target = join(root, to);
  const isOwned = (path: string) => owned.some((prefix) => relative(root, path).startsWith(prefix));
  const example = to.startsWith("examples/") ? join(root, ...to.split("/").slice(0, 2)) : undefined;
  const wanted = files(source)
    .map((file) => ({ file, path: join(target, relative(source, file)) }))
    .filter(({ path }) => {
      const inApp = example && relative(example, path);
      return inApp === undefined || !(MULTI_TENANT_FILES.includes(inApp) || isLeftOut(inApp));
    });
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

/** The example is an app made from the backend, plus these files of its own. */
const invoiceFiles = [
  // Copied below, from the version for apps without organisations.
  "src/workflows/histories/file-cleanup.",
  "src/access/",
  "src/actions/index.ts",
  "src/actions/invoices.",
  "src/db/schema.ts",
  "src/db/migrations/0002_",
  "src/db/migrations/0003_",
  "src/db/migrations/0004_",
  "src/generated/",
  "src/integrations/index.ts",
  "src/integrations/payments.ts",
  "src/services/index.ts",
  "src/services/invoices.ts",
  "src/workflows/index.ts",
  "src/workflows/invoice-",
  "src/workflows/histories/invoice-",
  "tests/integration/invoices.",
  "tests/support/payments-provider.ts",
  "tests/support/payout-steps.ts",
  "tests/support/until.ts",
  "tests/unit/payments.test.ts",
];

function syncExample(example: string, name: string): void {
  // The example keeps every server feature, so it tests all of the backend's code.
  const features = serverFeatures().map((feature) => feature.name);
  const owned = invoiceFiles.map((path) => `${example}/apps/server/${path}`);
  for (const path of ["src", "tests", "drizzle.config.ts", "tsconfig.json", "vitest.config.ts"]) {
    mirror(`backends/effect/${path}`, `${example}/apps/server/${path}`, owned);
  }
  const cleanup = "file-cleanup.1.json";
  put(
    join(root, example, "apps/server/src/workflows/histories", cleanup),
    readFileSync(join(root, "backends/effect/single-tenant/src/workflows/histories", cleanup)),
  );
  const skills = ["defect-core", "fast-ci-checks", "backend-effect"].map((folder) => `.agents/skills/${folder}`);
  mirror("checks", `${example}/checks`, [`${example}/${LOCK_FILE}`]);
  for (const path of ["AGENTS.md", "docs/SPEC.md", ...skills]) mirror(path, `${example}/${path}`);
  // The example's checks/ was copied just above, so its own fingerprints are its lock.
  put(join(root, example, LOCK_FILE), Buffer.from(lockText(join(root, example))));
  const manifest = { name, runtime: "node", features: Object.fromEntries(features.map((f) => [f, {}])) };
  put(join(root, example, "defect.json"), Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));

  const rendered = appFiles({ name, dir: example, web: "none", runtime: "node", features });
  for (const [path, contents] of Object.entries(rendered)) {
    // Examples are installed as part of this repository, so they have no workspace file of their own.
    if (path === "pnpm-workspace.yaml" || path === "README.md") continue;
    const text =
      path === ENV_FILE ? leftOut.reduce((all, each) => switchOff(all, each.name, path), contents) : contents;
    put(join(root, example, path), Buffer.from(text));
  }
}

syncExample("examples/effect", "defect-effect");

if (check && differences.length > 0) {
  console.error(`These copies are out of date. Change the source, then run pnpm sync.\n  ${differences.join("\n  ")}`);
  process.exit(1);
}
console.log(check ? "all copies match" : `${differences.length} files updated`);
