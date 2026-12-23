import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { addService, ENV_FILE, envRegion, SERVICES_FILE, serviceRegion } from "./app-files.js";
import type { AppManifest, Context, Feature, FeatureOptions, RegionSource } from "./features/feature.js";
import { features, findFeature, withRequired, worksWith } from "./features/index.js";
import { editPackage, type PackageJson, writeJson, sorted } from "./package-json.js";
import { packFile } from "./packs.js";
import { COMMAND, repoRoot } from "./place.js";
import { hasPlace, switchOff, switchOn } from "./regions.js";
import { applyTenancy, resolveTenancy } from "./tenancy.js";
import { fitsApp } from "./web-only.js";

/** The app's record of how it was made and which features it has. */
export const MANIFEST = "defect.json";

// Imports that would break ----------------------------------------------------------------------

const SKIP = new Set(["node_modules", "dist", ".next", ".output", ".tanstack", ".git"]);

function listFiles(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((entry) => (SKIP.has(entry) ? [] : listFiles(join(path, entry))));
}

const IMPORT = /(?:from|import)\s*\(?\s*"((?:\.{1,2}|@)\/[^"]+)"/g;

/** What "@/" stands for in the web app. */
function sourceFolder(file: string): string {
  const [web = ""] = /^.*\/apps\/web\//.exec(file.replaceAll("\\", "/")) ?? [];
  return existsSync(join(web, "src")) ? join(web, "src") : web;
}

function resolveImport(file: string, specifier: string): string[] {
  const inWeb = specifier.startsWith("@/");
  const target = inWeb ? join(sourceFolder(file), specifier.slice(2)) : resolve(dirname(file), specifier);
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

/** Defect used to be called dstack. Everything in an app from then has the old name, and is not carried over. */
export function refuseOldApp(app: string): void {
  if (existsSync(join(app, MANIFEST)) || !existsSync(join(app, "dstack.json"))) return;
  throw new Error(
    `${app} was made with dstack, which is now Defect, and cannot be moved over. Nothing has changed. ` +
      `Make a new app instead:\n  ${COMMAND} new`,
  );
}

export function readManifest(app: string): AppManifest {
  refuseOldApp(app);
  const path = join(app, MANIFEST);
  if (!existsSync(path)) throw new Error(`${app} has no ${MANIFEST}. Run this from an app made with defect new.`);
  return JSON.parse(readFileSync(path, "utf8"));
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

function editWebPackages(app: string, context: Context, feature: Feature, add: boolean): void {
  const packages = feature.webPackages?.(context);
  const path = join(app, "apps/web/package.json");
  // A new app has the server's part of every feature before it has a web app.
  if (!packages || !existsSync(path)) return;
  editPackage(path, (pkg) => {
    const others = Object.entries(pkg.dependencies ?? {}).filter(([name]) => !(name in packages));
    pkg.dependencies = sorted({ ...Object.fromEntries(others), ...(add ? packages : {}) });
  });
}

function editScripts(app: string, context: Context, feature: Feature, add: boolean): void {
  const scripts = feature.scripts?.(context);
  if (!scripts) return;
  editPackage(join(app, "package.json"), (pkg) => {
    const current = { ...pkg.scripts };
    for (const [name, command] of Object.entries(scripts)) {
      if (add) current[name] = command;
      else delete current[name];
    }
    pkg.scripts = current;
  });
}

/** Every part the feature has of files it shares. */
function regionsOf(feature: Feature, context: Context): RegionSource[] {
  // Both files are for the server.
  if (context.manifest.webOnly) return feature.regions?.(context) ?? [];
  const env = envRegion(feature, context);
  const service = serviceRegion(feature, context);
  return [
    ...(feature.regions?.(context) ?? []),
    ...(env === undefined ? [] : [{ to: ENV_FILE, text: env }]),
    ...(service === undefined ? [] : [{ to: SERVICES_FILE, text: service }]),
  ];
}

/** Whether the feature changes the action list, and with it everything in generated/. */
const changesActions = (feature: Feature, context: Context): boolean =>
  [...feature.files(context), ...(feature.regions?.(context) ?? [])].some(({ to }) =>
    /^apps\/server\/src\/(actions|access)\//.test(to),
  );

/** Whether generated/, as Defect hands it out, is wrong for an app with these features. See scripts/generate.ts. */
export function needsGenerate(context: Context, names: string[]): boolean {
  return features.some(
    (feature) => names.includes(feature.name) !== feature.onByDefault && changesActions(feature, context),
  );
}

/** Takes a feature's files and regions out. A file it shares may be gone, with the feature that owned it. */
export function takeOut(feature: Feature, context: Context): void {
  for (const { to } of regionsOf(feature, context)) {
    const target = join(context.app, to);
    if (existsSync(target)) writeFileSync(target, switchOff(readFileSync(target, "utf8"), feature.name, to));
  }
  for (const { to } of feature.files(context)) rmSync(join(context.app, to), { recursive: true, force: true });
}

/** Copies the feature's files, without what other features have in them that the app does not have. */
function copyFiles(feature: Feature, context: Context, missing: Feature[]): void {
  const { app, manifest } = context;
  const files = feature.files(context);
  const foreign = new Set(missing.flatMap((other) => other.files(context)).map(({ to }) => join(app, to)));
  for (const { from, to } of files) {
    const target = join(app, to);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(repoRoot, from), target, {
      recursive: true,
      filter: (path, copy) => !SKIP.has(basename(path)) && !foreign.has(copy),
    });
  }
  const style = (feature.name === "web" ? context.options : manifest.features.web)?.style;
  for (const path of files.flatMap(({ to }) => listFiles(join(app, to)))) {
    const styled = packFile(style, relative(app, path));
    if (styled !== undefined) cpSync(styled, path);
  }
  applyTenancy(
    app,
    manifest.multiTenant ?? false,
    files.map(({ to }) => to),
  );
  const copied = new Set(files.flatMap(({ to }) => listFiles(join(app, to))));
  for (const other of missing) {
    for (const { to } of regionsOf(other, context)) {
      const target = join(app, to);
      if (copied.has(target)) writeFileSync(target, switchOff(readFileSync(target, "utf8"), other.name, to));
    }
  }
}

/** Fills in the feature's part of each file it shares, except files that came with a feature the app lacks. */
function fillRegions(feature: Feature, context: Context, missing: Feature[]): void {
  const { app, manifest } = context;
  const foreign = missing.flatMap((other) => other.files(context)).map(({ to }) => to);
  for (const source of regionsOf(feature, context)) {
    const { to } = source;
    if (foreign.some((path) => to === path || to.startsWith(`${path}/`))) continue;
    const target = join(app, to);
    const text = readFileSync(target, "utf8");
    const from = "text" in source ? source.text : readFileSync(join(repoRoot, source.from), "utf8");
    const part = resolveTenancy(from, manifest.multiTenant ?? false, to);
    // An app older than the feature has no marker for it. In the files Defect writes, the place is known.
    if (to === ENV_FILE && !hasPlace(text, feature.name)) {
      writeFileSync(target, `${text}${text.endsWith("\n") ? "" : "\n"}${part}`);
    } else if (to === SERVICES_FILE && !hasPlace(text, feature.name)) {
      writeFileSync(target, addService(text, part));
    } else {
      writeFileSync(target, switchOn(text, part, feature.name, to));
    }
  }
}

function addOne(app: string, manifest: AppManifest, feature: Feature, options: FeatureOptions): void {
  const context: Context = { app, manifest, options };
  const missing = features.filter((other) => other !== feature && !manifest.features[other.name]);
  copyFiles(feature, context, missing);
  fillRegions(feature, context, missing);
  editServerPackages(app, context, feature, true);
  editWebPackages(app, context, feature, true);
  editScripts(app, context, feature, true);
  for (const skill of feature.skills ?? []) {
    cpSync(join(repoRoot, ".agents/skills", skill), join(app, ".agents/skills", skill), { recursive: true });
  }
  feature.afterAdd?.(context);

  manifest.features[feature.name] = options;
  writeManifest(app, manifest);
}

export type Change = { changed: boolean; message: string };

/** Refuses a feature that the app can never have, whatever version of Defect it is up to date with. */
export function refuseUnfit(manifest: AppManifest, name: string): void {
  if (fitsApp(findFeature(name), manifest)) return;
  throw new Error(
    `${name} needs a server, and this app was made with --web-only. Make a new app without it, and move your pages over`,
  );
}

/** Adds a feature, after any it requires that the app does not have. */
export function addFeature(app: string, name: string, options: FeatureOptions = {}): Change {
  const manifest = readManifest(app);
  if (manifest.features[name]) return { changed: false, message: `${name} is already installed` };
  const added = withRequired([name])
    .filter((each) => !manifest.features[each])
    .map(findFeature);
  refuseUnfit(manifest, name);
  const template = manifest.features.web ? (manifest.features.web.template ?? "tanstack") : options.template;
  const unfit = added.find((feature) => !worksWith(feature, template ?? "tanstack"));
  if (unfit) throw new Error(`${unfit.name} works only in a web app made with --web ${unfit.template}`);
  for (const feature of added) addOne(app, manifest, feature, feature.name === name ? options : {});

  const required = added.map((feature) => feature.name).filter((each) => each !== name);
  return {
    changed: true,
    message: [
      required.length > 0 ? `added ${name}, and ${required.join(" and ")}, which it requires` : `added ${name}`,
      ...(added.some((feature) => feature.env) && existsSync(join(app, ".env"))
        ? [`Its settings are in ${ENV_FILE}. Copy them to .env.`]
        : []),
    ].join("\n"),
  };
}

export function removeFeature(app: string, name: string): Change {
  const feature = findFeature(name);
  const manifest = readManifest(app);
  const options = manifest.features[name];
  if (!options) return { changed: false, message: `${name} is not installed` };
  if (manifest.webOnly) throw new Error("This app was made with --web-only, so without its web app nothing is left");
  const dependents = Object.keys(manifest.features).filter((each) => findFeature(each).requires?.includes(name));
  if (dependents.length > 0) {
    throw new Error(`${name} is required by ${dependents.join(" and ")}. Remove ${dependents.join(" and ")} first.`);
  }
  const context: Context = { app, manifest, options };

  const removed = new Set(feature.files(context).flatMap(({ to }) => listFiles(join(app, to))));
  const dangling = danglingImports(app, feature, removed);
  if (dangling.length > 0) {
    throw new Error(`Removing ${name} would break these imports. Remove them first:\n  ${dangling.join("\n  ")}`);
  }
  const hadTables = [...removed].some((path) => path.endsWith(".sql"));

  takeOut(feature, context);
  editServerPackages(app, context, feature, false);
  editWebPackages(app, context, feature, false);
  editScripts(app, context, feature, false);
  for (const skill of feature.skills ?? [])
    rmSync(join(app, ".agents/skills", skill), { recursive: true, force: true });
  feature.afterRemove?.(context);

  delete manifest.features[name];
  writeManifest(app, manifest);
  const tables = "Its tables stay in databases that have them, with their data. Adding it again uses them.";
  return { changed: true, message: hadTables ? `removed ${name}\n${tables}` : `removed ${name}` };
}
