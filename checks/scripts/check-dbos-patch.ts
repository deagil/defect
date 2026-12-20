import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const marker = join(root, "packages/api/src/workflows/runtime.ts");
const workflowDir = join(root, "packages/api/src/workflows");

if (!existsSync(workflowDir)) {
  console.error("check-dbos-patch: missing workflows/");
  process.exit(1);
}

const backend = process.env.DSTACK_BACKEND ?? "classic";
if (backend === "effect") {
  const files = readdirSync(workflowDir).filter((name) => name.endsWith(".ts"));
  const source = files.map((name) => readFileSync(join(workflowDir, name), "utf8")).join("\n");
  if (!source.includes("idempotencyKey") || !source.includes("Activity")) {
    console.error("check-dbos-patch: effect workflows need idempotencyKey and Activity");
    process.exit(1);
  }
  console.log("check-dbos-patch: effect ok");
  process.exit(0);
}

if (!existsSync(marker)) {
  console.error("check-dbos-patch: missing workflows/runtime.ts");
  process.exit(1);
}

const runtime = readFileSync(marker, "utf8");
if (!runtime.includes("applicationVersion")) {
  console.error("check-dbos-patch: DBOS config must set applicationVersion");
  process.exit(1);
}

const workflowFiles = readdirSync(workflowDir).filter(
  (name) => name.endsWith(".ts") && name !== "runtime.ts" && name !== "index.ts",
);
if (workflowFiles.length === 0) {
  console.error("check-dbos-patch: no workflow modules");
  process.exit(1);
}

for (const file of workflowFiles) {
  const source = readFileSync(join(workflowDir, file), "utf8");
  if (!source.includes("DBOS.patch(")) {
    console.error(`check-dbos-patch: ${file} must call DBOS.patch() for upgrade readiness`);
    process.exit(1);
  }
}

console.log("check-dbos-patch: ok");
