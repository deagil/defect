// Regenerates the API files each backend hands to new apps, for both kinds of app:
//   - backends/<backend>/src/generated/           single-tenant
//   - backends/<backend>/multi-tenant/generated/  multi-tenant
// Run it after changing an action in a backend. Apps check theirs with check-contracts.
import { spawnSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { applyTenancy } from "../cli/src/tenancy.js";

const root = join(import.meta.dirname, "..");

for (const backend of ["classic", "effect"]) {
  const folder = join(root, "backends", backend);
  // Inside the backend, so that its packages resolve. Laid out like an app, as applyTenancy expects.
  const scratch = join(folder, "node_modules/.dstack-generate");
  for (const multiTenant of [true, false]) {
    rmSync(scratch, { recursive: true, force: true });
    cpSync(join(folder, "src"), join(scratch, "apps/server/src"), { recursive: true });
    cpSync(join(folder, "package.json"), join(scratch, "apps/server/package.json"));
    applyTenancy(scratch, multiTenant, ["apps/server/src"]);
    const out = join(folder, multiTenant ? "multi-tenant/generated" : "src/generated");
    const result = spawnSync(process.execPath, ["--import", "tsx", join(scratch, "apps/server/src/core/generate.ts")], {
      cwd: folder,
      env: { ...process.env, DSTACK_GENERATED_DIR: out },
      stdio: ["ignore", "ignore", "inherit"],
    });
    rmSync(scratch, { recursive: true, force: true });
    if (result.status !== 0) process.exit(1);
  }
}
