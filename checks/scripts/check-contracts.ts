import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const generated = join(root, "packages/api/src/generated");
const files = ["openapi.json", "mcp-tools.json", "events.json", "reference.md", "llms.txt"];

const scratch = mkdtempSync(join(tmpdir(), "dstack-contracts-"));
const env = { ...process.env, DSTACK_GENERATED_DIR: scratch };

const result = spawnSync(
  process.execPath,
  ["--import", "tsx", join(root, "packages/api/src/core/generate.ts")],
  { cwd: root, env, encoding: "utf8" },
);

if (result.status !== 0) {
  const bun = spawnSync("bun", [join(root, "packages/api/src/core/generate.ts")], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  if (bun.status !== 0) {
    console.error(result.stderr || result.stdout);
    console.error(bun.stderr || bun.stdout);
    rmSync(scratch, { recursive: true, force: true });
    process.exit(1);
  }
}

let drifted = false;
for (const file of files) {
  const current = readFileSync(join(generated, file), "utf8");
  const next = readFileSync(join(scratch, file), "utf8");
  if (current !== next) {
    console.error(`check-contracts: drift in ${file}`);
    drifted = true;
  }
}

rmSync(scratch, { recursive: true, force: true });
if (drifted) {
  console.error("check-contracts: run the spec generator and commit generated/");
  process.exit(1);
}
console.log("check-contracts: ok");
