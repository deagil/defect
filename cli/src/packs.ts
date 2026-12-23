import { existsSync } from "node:fs";
import { join } from "node:path";
import { editPackage, sorted } from "./package-json.js";
import { repoRoot } from "./place.js";

/**
 * A style pack is a whole look for the web app: a theme, and the parts in components/ui that differ from
 * shadcn's. Its files are in cli/templates/style-<name>, at the paths they have in the web app's source, and
 * each takes the place of the same file of the template. The theme is styles.css there for every web app.
 *
 * Nothing runs to put one on, so the packages need not be installed, and `defect update` merges what changed
 * in a pack like everything else.
 */
export type Style = "shadcn" | "factory";
type Pack = {
  name: Style;
  title: string;
  summary: string;
  /** Packages the look needs, with their versions. */
  packages?: Record<string, string>;
  /** Offered only by a copy of Defect's repository, not by npx or the public customiser page. */
  localOnly?: boolean;
};

/** The first is what an app has without --style. shadcn's own look has no files, as the template has it already. */
export const packs: Pack[] = [
  { name: "shadcn", title: "shadcn", summary: "Plain and neutral, or any look from ui.shadcn.com/create" },
  {
    name: "factory",
    title: "Factory",
    localOnly: true,
    summary: "Fields, tabs and switches set into the page, with an inner shadow",
    packages: { "@fontsource-variable/inter": "5.3.2" },
  },
];

/** The packs to offer. The others still work when named, so that `defect update` can remake an app that has one. */
export const packsFor = (local: boolean): Pack[] => packs.filter((pack) => local || !pack.localOnly);

/** The packs this copy of Defect offers. What npx downloads has no .git. */
export const offeredPacks: Pack[] = packsFor(existsSync(join(repoRoot, ".git")));

/** The font of the template's theme. */
const FONT = "@fontsource-variable/geist";

/** The pack's version of one of the app's files, if it has one. */
export function packFile(style: Style | undefined, path: string): string | undefined {
  const inWeb = /^apps\/web\/(?:src\/)?(.+)$/.exec(path.replaceAll("\\", "/"))?.[1];
  if (style === undefined || inWeb === undefined) return undefined;
  const file = join(repoRoot, `cli/templates/style-${style}`, inWeb === "app/globals.css" ? "styles.css" : inWeb);
  return existsSync(file) ? file : undefined;
}

/** Gives the web app what a pack needs besides its files: its packages instead of the template's. */
export function addPack(web: string, style: Style | undefined): void {
  const packages = packs.find((pack) => pack.name === style)?.packages;
  if (packages === undefined) return;
  editPackage(join(web, "package.json"), (pkg) => {
    const { [FONT]: _font, ...others } = pkg.dependencies ?? {};
    pkg.dependencies = sorted({ ...others, ...packages });
  });
}
