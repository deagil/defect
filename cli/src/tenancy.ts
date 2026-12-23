import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Multi-tenancy is chosen once, by `defect new --multi-tenant`, and cannot be added or removed later.
 * The backends are written multi-tenant. Where the choice matters, they mark the code:
 *
 *   // defect:multi-tenant         // defect:single-tenant
 *   const scoped = byOrg(tx);      // const scoped = tx;
 *   // defect:end multi-tenant     // defect:end single-tenant
 *
 * The single-tenant lines are comments, so that the file is valid as it stands. Making an app keeps
 * the lines for its choice, uncommented, and drops the other lines and every marker, so the app reads
 * as if it had only ever been written one way. SQL files comment with `--` and Markdown with `<!-- -->`.
 */

const KINDS = ["multi-tenant", "single-tenant"] as const;
type Kind = (typeof KINDS)[number];

/** Files that only multi-tenant apps have, by path from the app root. */
export const MULTI_TENANT_FILES = [
  "apps/server/src/actions/org.invite.ts",
  "apps/server/src/actions/org.remove-member.ts",
  "apps/server/src/actions/org.set-role.ts",
  "apps/server/src/core/org-guard.ts",
  "apps/server/src/core/tenancy.ts",
  "apps/server/tests/integration/org-guard.test.ts",
  "apps/server/tests/integration/tenancy.test.ts",
  "checks/scripts/check-tenancy.ts",
];

function marker(line: string): { kind: Kind; end: boolean } | undefined {
  const text = /^\s*(?:\/\/|#|--|<!--) defect:(end )?([a-z-]+)(?: -->)?$/.exec(line);
  const kind = KINDS.find((candidate) => candidate === text?.[2]);
  return kind && { kind, end: Boolean(text?.[1]) };
}

function uncomment(line: string, where: string): string {
  if (line.trim() === "") return line;
  const commented = /^(\s*)(?:\/\/|#|--) ?(.*)$/.exec(line);
  if (!commented) throw new Error(`${where}: lines in a single-tenant region are written as comments`);
  return `${commented[1] ?? ""}${commented[2] ?? ""}`;
}

/** Keeps the lines for one choice, drops the other's, and removes every marker. */
export function resolveTenancy(text: string, multiTenant: boolean, file: string): string {
  if (!KINDS.some((kind) => text.includes(`defect:${kind}`))) return text;
  const keep: Kind = multiTenant ? "multi-tenant" : "single-tenant";
  const out: string[] = [];
  let open: Kind | undefined;
  // Set after a marker, so that the blank lines around markers and dropped regions do not pile up.
  let afterMarker = false;
  const add = (line: string) => {
    const afterBlank = out.at(-1)?.trim() === "";
    if (afterMarker && afterBlank && line.trim() === "") return;
    if (afterMarker && afterBlank && /^\s*[}\])]/.test(line)) out.pop();
    afterMarker = false;
    out.push(line);
  };
  for (const [index, line] of text.split("\n").entries()) {
    const where = `${file}:${index + 1}`;
    const found = marker(line);
    if (!found) {
      if (open === undefined) add(line);
      // Markdown has nothing to compile, so its single-tenant text is written plainly.
      else if (open === keep) add(open === "single-tenant" && !file.endsWith(".md") ? uncomment(line, where) : line);
      continue;
    }
    afterMarker = true;
    if (found.end) {
      if (open !== found.kind) throw new Error(`${where}: defect:end ${found.kind} without its start`);
      open = undefined;
    } else {
      if (open !== undefined) throw new Error(`${where}: defect:${found.kind} inside defect:${open}`);
      open = found.kind;
    }
  }
  if (open !== undefined) throw new Error(`${file}: defect:${open} is never closed`);
  return out.join("\n");
}

function walk(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((entry) => (entry === "node_modules" ? [] : walk(join(path, entry))));
}

/** Applies the choice to every file under these paths of an app, and removes files it does not have. */
export function applyTenancy(app: string, multiTenant: boolean, paths: string[]): void {
  if (!multiTenant) for (const path of MULTI_TENANT_FILES) rmSync(join(app, path), { force: true });
  for (const file of paths.flatMap((path) => walk(join(app, path)))) {
    if (!/\.(ts|tsx|sql|md)$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    const resolved = resolveTenancy(text, multiTenant, relative(app, file));
    if (resolved !== text) writeFileSync(file, resolved);
  }
}
