import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { envExample, inPackage } from "./app-files.js";
import type { Runtime } from "./index.js";
import { applyTenancy, resolveTenancy } from "./tenancy.js";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The app's record of how it was made and which features it has. */
export const MANIFEST = "dstack.json";

export type WebTemplate = "tanstack" | "next";
export type FeatureOptions = { template?: WebTemplate };

export type AppManifest = {
  name: string;
  /** Fixed when the app was made. */
  runtime: Runtime;
  features: Record<string, FeatureOptions>;
  /** Fixed when the app was made. Left out of single-tenant apps. */
  multiTenant?: boolean;
};

type Context = { app: string; manifest: AppManifest; options: FeatureOptions };
type Copy = { from: string; to: string };
/** Where a region comes from: a file in this repository, or text dstack writes itself. */
type RegionSource = { to: string; from: string } | { to: string; text: string };

export type Feature = {
  name: string;
  /** What to call it when asking someone whether they want it. */
  title: string;
  summary: string;
  /** Part of `dstack new` unless left out with `--without`. */
  onByDefault: boolean;
  /** Files and folders the feature owns outright: repository path, app path. */
  files: (context: Context) => Copy[];
  /** App files holding `// dstack:feature <name>` (or `#`) regions, and where the regions come from. */
  regions: (context: Context) => RegionSource[];
  /** Packages of apps/server, by section. Versions come from the backend's own package.json. */
  serverPackages?: (context: Context) => { dependencies?: string[]; devDependencies?: string[] };
  /** Scripts in the root package.json. */
  scripts?: (context: Context) => Record<string, string>;
  /** Those of its scripts that the app has without it too, and what they are then. */
  scriptsWithout?: (context: Context) => Record<string, string>;
  skills?: string[];
  /** Work after the files are copied, such as naming a template's package after the app. */
  afterAdd?: (context: Context) => void;
};

const server = (path: string): Copy => ({
  from: `backends/effect/${path}`,
  to: `apps/server/${path}`,
});

const TEMPLATE_NAME = "dstack-app";

type PackageJson = {
  name: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function editPackage(path: string, edit: (manifest: PackageJson) => void): void {
  const manifest: PackageJson = JSON.parse(readFileSync(path, "utf8"));
  edit(manifest);
  writeJson(path, manifest);
}

function sorted(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)));
}

export const features: Feature[] = [
  {
    name: "mcp",
    title: "MCP tools for AI agents",
    summary: "An MCP endpoint at /mcp with a tool for every action",
    onByDefault: true,
    files: () =>
      ["src/surfaces/mcp.ts", "src/surfaces/mcp-auth.ts", "tests/integration/mcp-oauth.test.ts"].map((path) =>
        server(path),
      ),
    regions: ({ manifest }) => [
      server("src/server.ts"),
      server("src/auth.ts"),
      server("tests/integration/server.test.ts"),
      ...(manifest.multiTenant ? [server("tests/integration/tenancy.test.ts")] : []),
    ],
    serverPackages: () => ({
      dependencies: ["@better-auth/oauth-provider", "@modelcontextprotocol/server"],
      devDependencies: ["@modelcontextprotocol/client"],
    }),
  },
  {
    name: "docs",
    title: "API reference page",
    summary: "An API reference page at /docs, built from openapi.json",
    onByDefault: true,
    files: () => [server("src/surfaces/docs-page.ts")],
    regions: () => [server("src/surfaces/http.ts"), server("tests/integration/server.test.ts")],
  },
  {
    name: "passkeys",
    title: "Passkeys",
    summary: "Sign-in with passkeys (WebAuthn) alongside email and password",
    onByDefault: false,
    files: () => ["tests/integration/passkeys.test.ts", "tests/support/webauthn.ts"].map((path) => server(path)),
    regions: ({ manifest }) => [server("src/auth.ts"), { to: ".env.example", text: envExample(manifest.multiTenant) }],
    serverPackages: () => ({ dependencies: ["@better-auth/passkey"] }),
  },
  {
    name: "workflows",
    title: "Background workflows",
    summary: "Durable workflows started by actions or on a schedule",
    onByDefault: false,
    files: () =>
      [
        "src/core/workflow.ts",
        "src/core/replay.ts",
        "src/workflows",
        "tests/unit/workflow-histories.test.ts",
        "src/core/workflow-engine.ts",
        "tests/integration/cluster.test.ts",
        "tests/integration/workflow-recovery.test.ts",
        "tests/support/recovery-worker.ts",
      ].map((path) => server(path)),
    regions: ({ manifest }) => [
      ...["src/server.ts", "src/core/context.ts", "src/core/runner.ts", "tests/integration/runner.test.ts"].map(
        (path) => server(path),
      ),
      ...(manifest.multiTenant ? [server("tests/integration/org-guard.test.ts")] : []),
      { to: ".env.example", text: envExample(manifest.multiTenant) },
    ],
  },
  {
    name: "otel",
    title: "OpenTelemetry traces",
    summary: "OpenTelemetry traces over OTLP when OTEL_EXPORTER_OTLP_ENDPOINT is set: actions, SQL, integrations",
    onByDefault: false,
    files: () => ["src/core/otel.ts", "tests/integration/tracing.test.ts"].map((path) => server(path)),
    regions: () => [server("src/server.ts")],
    serverPackages: () => ({
      dependencies: [
        "@effect/opentelemetry",
        "@opentelemetry/api",
        "@opentelemetry/exporter-trace-otlp-http",
        "@opentelemetry/resources",
        "@opentelemetry/sdk-trace",
        "@opentelemetry/semantic-conventions",
      ],
    }),
  },
  {
    name: "web",
    title: "Web app",
    summary: "A web app in apps/web that calls the actions through the generated client (--web tanstack|next)",
    onByDefault: false,
    files: ({ options }) => [{ from: `cli/templates/web-${options.template ?? "tanstack"}`, to: "apps/web" }],
    regions: ({ manifest }) => [{ to: ".env.example", text: envExample(manifest.multiTenant, true) }],
    scripts: ({ manifest: { runtime } }) => ({
      // Both at once, so that one command gives the whole app on port 3000. Not with bun's --filter:
      // the web app depends on the server, so bun would wait for the server to end first.
      dev: runtime === "bun" ? "bun run --parallel dev:server dev:web" : "pnpm --parallel --filter './apps/*' dev",
      "dev:server": inPackage(runtime, "server", "dev"),
      "dev:web": inPackage(runtime, "web", "dev"),
    }),
    scriptsWithout: ({ manifest: { runtime } }) => ({ dev: inPackage(runtime, "server", "dev") }),
    skills: ["frontend-web"],
    afterAdd: ({ app, manifest }) => {
      const web = join(app, "apps/web");
      editPackage(join(web, "package.json"), (pkg) => {
        pkg.name = `@${manifest.name}/web`;
        pkg.dependencies = { [`@${manifest.name}/server`]: "workspace:*", ...pkg.dependencies };
        if (manifest.runtime === "bun") {
          pkg.scripts = { ...pkg.scripts, typecheck: "bun check" };
          delete pkg.devDependencies?.tsrs;
        }
      });
      const sources = readdirSync(web, { recursive: true, encoding: "utf8" }).filter((file) =>
        /\.(ts|tsx|css|json)$/.test(file),
      );
      for (const file of sources) {
        const path = join(web, file);
        writeFileSync(path, readFileSync(path, "utf8").replaceAll(TEMPLATE_NAME, manifest.name));
      }
    },
  },
];

export function findFeature(name: string): Feature {
  const feature = features.find((candidate) => candidate.name === name);
  if (!feature) throw new Error(`Unknown feature ${name}. Features: ${features.map((f) => f.name).join(", ")}`);
  return feature;
}

// Regions ---------------------------------------------------------------------------------------

// TypeScript files mark regions with //, and .env and YAML files with #.
const PREFIXES = ["//", "#"];
const isLine = (line: string, text: string) => PREFIXES.some((prefix) => line.trim() === `${prefix} ${text}`);
const startLine = (name: string) => `dstack:feature ${name}`;
const endLine = (name: string) => `dstack:end ${name}`;
const offLine = (name: string) => `dstack:feature ${name} (off)`;

type Block = { start: number; end: number };

function blocks(lines: string[], name: string, file: string): Block[] {
  const found: Block[] = [];
  let open: number | undefined;
  for (const [index, line] of lines.entries()) {
    if (isLine(line, startLine(name))) {
      if (open !== undefined) throw new Error(`${file}: region ${name} opened twice`);
      open = index;
    } else if (isLine(line, endLine(name))) {
      if (open === undefined) throw new Error(`${file}: region ${name} closed before it opened`);
      found.push({ start: open, end: index });
      open = undefined;
    }
  }
  if (open !== undefined) throw new Error(`${file}: region ${name} is never closed`);
  return found;
}

/** Replaces each region with a one-line marker, keeping its indentation. */
export function switchOff(text: string, name: string, file: string): string {
  const lines = text.split("\n");
  for (const block of blocks(lines, name, file).toReversed()) {
    const opening = /^\s*(\/\/|#) /.exec(lines[block.start] ?? "")?.[0] ?? "// ";
    lines.splice(block.start, block.end - block.start + 1, `${opening}${offLine(name)}`);
  }
  return lines.join("\n");
}

/** Puts each region of `source` back in place of the markers in `text`, in order. */
export function switchOn(text: string, source: string, name: string, file: string): string {
  const lines = text.split("\n");
  const sourceLines = source.split("\n");
  const regions = blocks(sourceLines, name, file).map((block) => sourceLines.slice(block.start, block.end + 1));
  const markers = lines.flatMap((line, index) => (isLine(line, offLine(name)) ? [index] : []));
  if (markers.length !== regions.length) {
    throw new Error(
      `${file} has ${markers.length} "${offLine(name)}" markers where dstack has ${regions.length} regions. ` +
        "Put the markers back where the feature's code goes, then try again.",
    );
  }
  for (const [position, index] of [...markers.entries()].toReversed()) {
    lines.splice(index, 1, ...(regions[position] ?? []));
  }
  return lines.join("\n");
}

// Imports that would break ----------------------------------------------------------------------

const SKIP = new Set(["node_modules", "dist", ".next", ".output", ".tanstack", ".git"]);

function listFiles(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((entry) => (SKIP.has(entry) ? [] : listFiles(join(path, entry))));
}

const IMPORT = /(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g;

function resolveImport(file: string, specifier: string): string[] {
  const target = resolve(dirname(file), specifier);
  const bare = target.replace(/\.js$/, "");
  return [target, `${bare}.ts`, `${bare}.tsx`, join(target, "index.ts")];
}

/** App files outside the feature that would import something the feature removes. */
function danglingImports(app: string, feature: Feature, removed: Set<string>): string[] {
  const found: string[] = [];
  for (const file of listFiles(join(app, "apps"))) {
    if (removed.has(file) || !/\.(ts|tsx)$/.test(file)) continue;
    const text = switchOff(readFileSync(file, "utf8"), feature.name, file);
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1] ?? "";
      if (resolveImport(file, specifier).some((candidate) => removed.has(candidate))) {
        found.push(`${relative(app, file)} imports ${specifier}`);
      }
    }
  }
  return found;
}

// Adding and removing ---------------------------------------------------------------------------

export function readManifest(app: string): AppManifest {
  const path = join(app, MANIFEST);
  if (!existsSync(path)) throw new Error(`${app} has no ${MANIFEST}. Run this from an app made with dstack new.`);
  const manifest: AppManifest & { backend?: string } = JSON.parse(readFileSync(path, "utf8"));
  // Apps made before Effect became the only backend name theirs. Effect's files would break a classic one.
  if (manifest.backend === "classic") {
    throw new Error(`${app} uses the classic backend. Run dstack from the classic branch of its repository instead.`);
  }
  return manifest;
}

export function writeManifest(app: string, manifest: AppManifest): void {
  writeJson(join(app, MANIFEST), {
    ...manifest,
    features: Object.fromEntries(Object.entries(manifest.features).toSorted(([a], [b]) => a.localeCompare(b))),
  });
}

function editServerPackages(app: string, context: Context, feature: Feature, add: boolean): void {
  const packages = feature.serverPackages?.(context);
  if (!packages) return;
  const source: PackageJson = JSON.parse(readFileSync(join(repoRoot, "backends/effect/package.json"), "utf8"));
  editPackage(join(app, "apps/server/package.json"), (pkg) => {
    for (const section of ["dependencies", "devDependencies"] as const) {
      const current = { ...pkg[section] };
      for (const name of packages[section] ?? []) {
        if (!add) {
          delete current[name];
          continue;
        }
        const version = source[section]?.[name];
        if (!version) throw new Error(`backends/effect/package.json has no ${name} in ${section}`);
        current[name] = version;
      }
      pkg[section] = sorted(current);
    }
  });
}

function editScripts(app: string, context: Context, feature: Feature, add: boolean): void {
  const scripts = feature.scripts?.(context);
  if (!scripts) return;
  editPackage(join(app, "package.json"), (pkg) => {
    const without = feature.scriptsWithout?.(context) ?? {};
    const current = { ...pkg.scripts };
    for (const [name, command] of Object.entries(scripts)) {
      const wanted = add ? command : without[name];
      if (wanted === undefined) delete current[name];
      else current[name] = wanted;
    }
    pkg.scripts = current;
  });
}

export type Change = { changed: boolean; message: string };

export function addFeature(app: string, name: string, options: FeatureOptions = {}): Change {
  const feature = findFeature(name);
  const manifest = readManifest(app);
  if (manifest.features[name]) return { changed: false, message: `${name} is already installed` };
  const context: Context = { app, manifest, options };

  for (const { from, to } of feature.files(context)) {
    const target = join(app, to);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(repoRoot, from), target, { recursive: true, filter: (path) => !SKIP.has(basename(path)) });
  }
  const multiTenant = manifest.multiTenant ?? false;
  applyTenancy(
    app,
    multiTenant,
    feature.files(context).map(({ to }) => to),
  );
  for (const region of feature.regions(context)) {
    const target = join(app, region.to);
    const source = "text" in region ? region.text : readFileSync(join(repoRoot, region.from), "utf8");
    const resolved = resolveTenancy(source, multiTenant, region.to);
    writeFileSync(target, switchOn(readFileSync(target, "utf8"), resolved, name, region.to));
  }
  editServerPackages(app, context, feature, true);
  editScripts(app, context, feature, true);
  for (const skill of feature.skills ?? []) {
    cpSync(join(repoRoot, ".agents/skills", skill), join(app, ".agents/skills", skill), { recursive: true });
  }
  feature.afterAdd?.(context);

  manifest.features[name] = options;
  writeManifest(app, manifest);
  return { changed: true, message: `added ${name}` };
}

export function removeFeature(app: string, name: string): Change {
  const feature = findFeature(name);
  const manifest = readManifest(app);
  const options = manifest.features[name];
  if (!options) return { changed: false, message: `${name} is not installed` };
  const context: Context = { app, manifest, options };

  const owned = feature.files(context).map(({ to }) => join(app, to));
  const removed = new Set(owned.flatMap(listFiles));
  const dangling = danglingImports(app, feature, removed);
  if (dangling.length > 0) {
    throw new Error(`Removing ${name} would break these imports. Remove them first:\n  ${dangling.join("\n  ")}`);
  }

  for (const { to } of feature.regions(context)) {
    const target = join(app, to);
    writeFileSync(target, switchOff(readFileSync(target, "utf8"), name, to));
  }
  for (const path of owned) rmSync(path, { recursive: true, force: true });
  editServerPackages(app, context, feature, false);
  editScripts(app, context, feature, false);
  for (const skill of feature.skills ?? [])
    rmSync(join(app, ".agents/skills", skill), { recursive: true, force: true });

  delete manifest.features[name];
  writeManifest(app, manifest);
  return { changed: true, message: `removed ${name}` };
}
