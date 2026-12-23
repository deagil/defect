// Regenerates the API artifacts into a scratch folder and compares them with the committed ones.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const committed = join(root, "apps/server/src/generated");
const files = ["openapi.json", "mcp-tools.json", "events.json", "reference.md", "access.md", "llms.txt", "client.ts"];

const scratch = mkdtempSync(join(tmpdir(), "defect-contracts-"));
const flags = "bun" in process.versions ? [] : ["--import", "tsx"];
const generated = spawnSync(process.execPath, [...flags, join(root, "apps/server/src/core/generate.ts")], {
  cwd: join(root, "apps/server"),
  env: { ...process.env, DEFECT_GENERATED_DIR: scratch },
  encoding: "utf8",
});

const read = (directory: string, file: string): string | undefined => {
  try {
    return readFileSync(join(directory, file), "utf8");
  } catch {
    return undefined;
  }
};
const drifted = files.filter((file) => read(scratch, file) !== read(committed, file));
rmSync(scratch, { recursive: true, force: true });

if (generated.status !== 0) {
  console.error(`check-contracts: the generator failed\n${generated.stderr}${generated.stdout}`);
  process.exit(1);
}
if (drifted.length > 0) {
  console.error(`check-contracts: out of date: ${drifted.join(", ")}. Run spec:generate and commit the result.`);
  process.exit(1);
}
console.log("check-contracts: ok");
