// Regenerates the API files the backend hands to new apps, for both kinds of app:
//   - backends/effect/src/generated/           single-tenant
//   - backends/effect/multi-tenant/generated/  multi-tenant
// They fit an app with the usual features. An app whose features bring other actions writes its own, once
// its packages are installed.
// Run it after changing an action in the backend. Apps check theirs with check-contracts.
import { spawnSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { takeOut } from "../cli/src/change-feature.js";
import { features } from "../cli/src/features/index.js";
import { applyTenancy } from "../cli/src/tenancy.js";

const root = join(import.meta.dirname, "..");

const folder = join(root, "backends/effect");
// Inside the backend, so that its packages resolve. Laid out like an app, as applyTenancy expects.
const scratch = join(folder, "node_modules/.dstack-generate");
for (const multiTenant of [true, false]) {
  rmSync(scratch, { recursive: true, force: true });
  cpSync(join(folder, "src"), join(scratch, "apps/server/src"), { recursive: true });
  cpSync(join(folder, "package.json"), join(scratch, "apps/server/package.json"));
  applyTenancy(scratch, multiTenant, ["apps/server/src"]);
  const manifest = { name: "dstack-app", runtime: "node" as const, multiTenant, features: {} };
  for (const feature of features) {
    if (!feature.onByDefault) takeOut(feature, { app: scratch, manifest, options: {} });
  }
  const out = join(folder, multiTenant ? "multi-tenant/generated" : "src/generated");
  const result = spawnSync(process.execPath, ["--import", "tsx", join(scratch, "apps/server/src/core/generate.ts")], {
    cwd: folder,
    env: { ...process.env, DSTACK_GENERATED_DIR: out },
    stdio: ["ignore", "ignore", "inherit"],
  });
  rmSync(scratch, { recursive: true, force: true });
  if (result.status !== 0) process.exit(1);
}
