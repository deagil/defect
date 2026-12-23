import { createHash } from "node:crypto";
import type { Runtime } from "../index.js";
import type { Style } from "../packs.js";

export type WebTemplate = "tanstack" | "next";
export type FeatureOptions = {
  template?: WebTemplate;
  /** The shadcn preset that the web app was styled with, if any. */
  preset?: string;
  /** The style pack the web app has, if not shadcn. What is added later gets it too. */
  style?: Style;
};

export type AppManifest = {
  name: string;
  /** Fixed when the app was made. */
  runtime: Runtime;
  features: Record<string, FeatureOptions>;
  /** Fixed when the app was made. Left out of single-tenant apps. */
  multiTenant?: boolean;
  /** Fixed when the app was made. It has no server, and so no feature but `web`. Left out of other apps. */
  webOnly?: boolean;
  /** The commit of Defect that the app is up to date with. `defect update` starts from it. */
  version?: string;
};

export type Context = { app: string; manifest: AppManifest; options: FeatureOptions };
export type Copy = { from: string; to: string };
/** Where a region comes from: a file in this repository, or text Defect writes itself. */
export type RegionSource = Copy | { to: string; text: string };

/**
 * One feature, in a file of its own in this folder and one line in index.ts.
 *
 * - An action or a table: the feature owns its file, such as `src/actions/files.list.ts` or
 *   `src/db/files-schema.ts`, and has a region in the list that names it, `src/actions/index.ts` or
 *   `src/db/schema.ts`.
 * - The migration for a table goes in a folder named after the feature, `src/db/migrations/<name>/`,
 *   numbered from 0001. It may refer to Defect's tables, but not to another feature's.
 * - A setting is described in `env`. If it must be right for the server to start, read it in a region of
 *   `src/env.ts`. Someone who adds the feature has no value for it yet, so prefer a default that works
 *   while `DEFECT_ENV` is `development`. If there is none, give the servers that the tests start a value,
 *   in a region of `tests/support/server.ts`.
 *
 * The example keeps every feature, so its own `actions/index.ts` and `db/schema.ts` need the regions too.
 */
export type Feature = {
  name: string;
  /** What to call it when asking someone whether they want it. */
  title: string;
  summary: string;
  /** Part of `defect new` unless left out with `--without`. */
  onByDefault: boolean;
  /** Features it does not work without. Adding it adds them, and they cannot be removed before it. */
  requires?: string[];
  /** The only web app it works in. Such a feature lives in apps/web, and needs `requires: ["web"]`. */
  template?: WebTemplate;
  /** Files and folders the feature owns outright: repository path, app path. */
  files: (context: Context) => Copy[];
  /** App files holding `// defect:feature <name>` (or `#`) regions, and where the regions come from. */
  regions?: (context: Context) => RegionSource[];
  /** Its settings, as lines of .env.example. */
  env?: (context: Context) => string;
  /**
   * What it needs running in development, as entries under `services:` in compose.yaml, indented by two
   * spaces. `dev` starts it. Take its port from `servicePort`, so that apps do not clash.
   */
  service?: (context: Context) => string;
  /** Packages of apps/server, by section. Versions come from the backend's own package.json. */
  serverPackages?: (context: Context) => { dependencies?: string[]; devDependencies?: string[] };
  /** Packages of apps/web, with their versions, because the web app does without them otherwise. */
  webPackages?: (context: Context) => Record<string, string>;
  /** Scripts in the root package.json. `dev` runs every one whose name starts with `dev:`. */
  scripts?: (context: Context) => Record<string, string>;
  skills?: string[];
  /** Work after the files are copied, such as naming a template's package after the app. */
  afterAdd?: (context: Context) => void;
  /** Work after the files are gone, such as putting back a page that the feature took the place of. */
  afterRemove?: (context: Context) => void;
};

/** A file that has the same path in the backend and in an app's server. */
export const server = (path: string): Copy => ({
  from: `backends/effect/${path}`,
  to: `apps/server/${path}`,
});

/**
 * The port a service in compose.yaml has on this computer. It comes from the app's name, so that apps
 * running at the same time have different ones, and everyone working on an app has the same.
 */
export const servicePort = (app: string, service: string): number =>
  16_432 + (createHash("sha256").update(`${app}/${service}`).digest().readUInt16BE() % 10_000);

/** Runs a script of one package of the app, from its root. */
export const inPackage = (runtime: Runtime, folder: string, script: string): string =>
  runtime === "bun" ? `bun run --cwd apps/${folder} ${script}` : `pnpm --filter ./apps/${folder} ${script}`;
