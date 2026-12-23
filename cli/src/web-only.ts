import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppManifest, Feature, WebTemplate } from "./features/feature.js";
import { editPackage } from "./package-json.js";
import { repoRoot } from "./place.js";

/**
 * `defect new --web-only` makes an app without a server, and so without a database or sign-in. It is chosen
 * once, and `webOnly` in defect.json records it.
 *
 * Its web app comes from the same templates as any other. What calls the server is then taken out, and the few
 * files that cannot do without it have a version of their own in cli/templates/web-only-<template>. The
 * instructions for agents are in cli/templates/web-only.
 */

/** Checks of the server. The rest of checks/ is the same in every app. */
const SERVER_CHECKS = ["contracts", "determinism", "migrations", "primitives", "tenancy"];

/** Files of the web app that call the server, by path from its source folder. */
const CALLS_SERVER = [
  "app/sign-in",
  "routes/sign-in.tsx",
  "components/api-status.tsx",
  "components/sign-in.tsx",
  "lib/api.ts",
  "lib/auth.ts",
  "lib/next-page.ts",
];

/** Whether the app can have the feature. All but the web app itself have a part in the server, or need sign-in. */
export const fitsApp = (feature: Feature, { webOnly = false }: Pick<AppManifest, "webOnly">): boolean =>
  !webOnly || feature.name === "web";

/** docs/SPEC.md of an app that is only a web app. The part about flows is the same as in any other. */
function spec(): string {
  const text = readFileSync(join(repoRoot, "cli/templates/web-only/docs/SPEC.md"), "utf8");
  const whole = readFileSync(join(repoRoot, "docs/SPEC.md"), "utf8");
  const flows = /^### Stepped flows\n[^]*?(?=^#{2,3} )/m.exec(whole)?.[0];
  if (flows === undefined) throw new Error('docs/SPEC.md has no part called "Stepped flows"');
  return text.replace("<!-- Stepped flows -->", () => flows.slice(1).trimEnd());
}

/** Writes the instructions for agents, and takes the server's checks out of checks/. */
export function writeWebOnlyDocs(app: string): void {
  cpSync(join(repoRoot, "cli/templates/web-only"), app, { recursive: true });
  writeFileSync(join(app, "docs/SPEC.md"), spec());
  for (const name of SERVER_CHECKS) rmSync(join(app, `checks/scripts/check-${name}.ts`), { force: true });
}

/** Takes the server out of a web app that has just been copied from its template. */
export function withoutServer(app: string, template: WebTemplate): void {
  const web = join(app, "apps/web");
  const source = existsSync(join(web, "src")) ? join(web, "src") : web;
  for (const path of CALLS_SERVER) rmSync(join(source, path), { recursive: true, force: true });
  cpSync(join(repoRoot, `cli/templates/web-only-${template}`), web, { recursive: true });
  cpSync(join(repoRoot, "cli/templates/web-only/.agents"), join(app, ".agents"), { recursive: true });
  editPackage(join(web, "package.json"), (pkg) => {
    delete pkg.dependencies?.["better-auth"];
  });
}
