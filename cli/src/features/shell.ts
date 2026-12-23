import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "../place.js";
import type { Context, Feature } from "./feature.js";
import { nameAfterApp } from "./web.js";

const TEMPLATE = "cli/templates/shell-tanstack";
const WEB_TEMPLATE = "cli/templates/web-tanstack";
const HOME = "src/routes/index.tsx";
const SHELL_HOME = "src/routes/_app/index.tsx";
const ROUTES = "src/routeTree.gen.ts";

/** Pages and parts about an organisation's people. Only multi-tenant apps have them. */
const MULTI_TENANT = ["routes/_app/members.tsx", "routes/accept-invitation.tsx", "shell/organisation.tsx"];

const templateFiles = readdirSync(join(repoRoot, TEMPLATE, "src"), { recursive: true, encoding: "utf8" })
  .map((path) => path.replaceAll("\\", "/"))
  .filter((path) => /\.tsx?$/.test(path))
  .toSorted();

const filesFor = (multiTenant: boolean): string[] =>
  templateFiles.filter((path) => multiTenant || !MULTI_TENANT.includes(path)).map((path) => `src/${path}`);

const read = (path: string): string => readFileSync(path, "utf8");

/** Copies one of the template's files in place of another, unless the app has changed that one. */
function replace(target: string, untouched: string, by: string): void {
  if (existsSync(target) && read(target) === untouched) cpSync(by, target);
}

/**
 * TanStack writes its list of routes again whenever the app is started or built. A new app is checked
 * before that, so it gets the list that TanStack writes for the pages it has.
 */
const routesWithShell = ({ manifest }: Context): string =>
  join(repoRoot, TEMPLATE, `route-trees/${manifest.multiTenant ? "multi" : "single"}-tenant/routeTree.gen.ts`);
const routesWithout = join(repoRoot, WEB_TEMPLATE, ROUTES);

export const shell: Feature = {
  name: "shell",
  title: "App shell",
  summary: "Navigation, page titles, search, dialogs, account and settings pages, and commands for agents",
  onByDefault: false,
  requires: ["web"],
  template: "tanstack",
  files: ({ manifest }) =>
    filesFor(manifest.multiTenant ?? false).map((path) => ({ from: `${TEMPLATE}/${path}`, to: `apps/web/${path}` })),
  regions: () =>
    ["src/routes/__root.tsx", "src/components/web-mcp.tsx"].map((path) => ({
      from: `${WEB_TEMPLATE}/${path}`,
      to: `apps/web/${path}`,
    })),
  webPackages: ["better-auth"],
  skills: ["app-shell"],
  afterAdd: (context) => {
    const { app, manifest } = context;
    const web = join(app, "apps/web");
    nameAfterApp(web, filesFor(manifest.multiTenant ?? false), manifest.name);

    // Both are the page at /. One that the app has changed moves into the shell.
    const home = join(web, HOME);
    if (existsSync(home)) {
      const was = read(join(repoRoot, WEB_TEMPLATE, HOME)).replaceAll("defect-app", manifest.name);
      const own = read(home);
      if (own !== was) {
        const moved = own.replace('createFileRoute("/")', 'createFileRoute("/_app/")');
        writeFileSync(join(web, SHELL_HOME), moved);
      }
      rmSync(home);
    }
    replace(join(web, ROUTES), read(routesWithout), routesWithShell(context));
  },
  afterRemove: (context) => {
    const web = join(context.app, "apps/web");
    if (!existsSync(join(web, HOME))) {
      cpSync(join(repoRoot, WEB_TEMPLATE, HOME), join(web, HOME));
      nameAfterApp(web, [HOME], context.manifest.name);
    }
    replace(join(web, ROUTES), read(routesWithShell(context)), routesWithout);
  },
};
