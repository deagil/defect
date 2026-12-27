import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { webImage } from "../images.js";
import { editPackage, sorted } from "../package-json.js";
import { addPack } from "../packs.js";
import { withoutServer } from "../web-only.js";
import { type Feature, inPackage } from "./feature.js";

const TEMPLATE_NAME = "defect-app";

/** Puts the app's name in files that came from a template. */
export function nameAfterApp(folder: string, files: string[], name: string): void {
  for (const file of files) {
    const path = join(folder, file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll(TEMPLATE_NAME, name));
  }
}

export const web: Feature = {
  name: "web",
  title: "Web app",
  summary: "A web app in apps/web that calls the actions through the generated client (--web tanstack|next)",
  onByDefault: false,
  files: ({ options: { template = "tanstack" } }) => [
    { from: `cli/templates/web-${template}`, to: "apps/web" },
    // The same in every web app: stepped flows, and signing in.
    { from: "cli/templates/web-shared", to: template === "next" ? "apps/web" : "apps/web/src" },
  ],
  env: () => `# The web app is on port 3000 and passes requests on to the server here. Without a web app, the
# server has port 3000 itself.
PORT=3001
`,
  // Without a server, `dev` starts the web app itself.
  scripts: ({ manifest: { runtime, webOnly } }): Record<string, string> =>
    webOnly ? {} : { "dev:web": inPackage(runtime, "web", "dev") },
  skills: ["frontend-web"],
  afterAdd: ({ app, manifest, options }) => {
    const folder = join(app, "apps/web");
    if (manifest.webOnly) withoutServer(app, options.template ?? "tanstack");
    addPack(folder, options.style);
    editPackage(join(folder, "package.json"), (pkg) => {
      pkg.name = `@${manifest.name}/web`;
      if (!manifest.webOnly) {
        pkg.dependencies = sorted({ [`@${manifest.name}/server`]: "workspace:*", ...pkg.dependencies });
      }
      if (manifest.runtime === "bun") {
        const { start } = pkg.scripts ?? {};
        pkg.scripts = {
          ...pkg.scripts,
          typecheck: "bun check",
          ...(start === "node serve.ts" ? { start: "bun serve.ts" } : {}),
        };
        delete pkg.devDependencies?.tsrs;
      }
    });
    const sources = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) =>
      /\.(ts|tsx|css|json)$/.test(file),
    );
    nameAfterApp(folder, sources, manifest.name);
    writeFileSync(
      join(folder, "Dockerfile"),
      webImage(manifest.runtime, options.template ?? "tanstack", manifest.webOnly),
    );
  },
};
