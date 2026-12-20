import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

const required = [
  "packages/api/src/core",
  "packages/api/src/actions",
  "packages/api/src/workflows",
  "packages/api/src/surfaces",
  "packages/api/src/integrations",
  "packages/api/src/generated",
];

// Git and GitHub only read these from here, so a copy anywhere else does nothing.
const wiring = [".github/workflows/ci.yml", "lefthook.yml", ".gitignore", ".oxfmtrc.json", ".prettierignore"];

const generated = ["client.ts", "openapi.json", "mcp-tools.json", "events.json", "reference.md", "llms.txt"];

const surfaces = ["http.ts", "mcp.ts", "chat.ts", "webhooks.ts"];

function fail(message: string): never {
  console.error(`check-structure: ${message}`);
  process.exit(1);
}

for (const rel of required) {
  const path = join(root, rel);
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    fail(`missing directory ${rel}`);
  }
}

for (const file of wiring) {
  if (!existsSync(join(root, file))) fail(`missing ${file}`);
}

for (const file of generated) {
  const path = join(root, "packages/api/src/generated", file);
  if (!existsSync(path)) fail(`missing generated artifact ${file}`);
}

for (const file of surfaces) {
  const path = join(root, "packages/api/src/surfaces", file);
  if (!existsSync(path)) fail(`missing surface ${file}`);
}

const actionsDir = join(root, "packages/api/src/actions");
const actions = readdirSync(actionsDir).filter((name) => name.endsWith(".ts") && name !== "index.ts");
if (actions.length === 0) fail("actions/ has no action modules");

console.log("check-structure: ok");
