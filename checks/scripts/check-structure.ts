import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

/** Made with --web-only, so without a server. */
const { webOnly = false }: { webOnly?: boolean } = JSON.parse(readFileSync(join(root, "defect.json"), "utf8"));

const required = webOnly
  ? ["apps/web"]
  : [
      "apps/server/src/core",
      "apps/server/src/actions",
      "apps/server/src/surfaces",
      "apps/server/src/integrations",
      "apps/server/src/generated",
    ];

// Git and GitHub only read these from here, so a copy anywhere else does nothing.
const wiring = [".github/workflows/ci.yml", "lefthook.yml", ".gitignore", ".oxfmtrc.json", ".prettierignore"];

const generated = [
  "client.ts",
  "openapi.json",
  "mcp-tools.json",
  "events.json",
  "reference.md",
  "access.md",
  "llms.txt",
];

// mcp.ts is a feature, so an app may leave it out.
const surfaces = ["http.ts", "chat.ts", "webhooks.ts"];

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

if (!webOnly) {
  for (const file of generated) {
    const path = join(root, "apps/server/src/generated", file);
    if (!existsSync(path)) fail(`missing generated artifact ${file}`);
  }

  for (const file of surfaces) {
    const path = join(root, "apps/server/src/surfaces", file);
    if (!existsSync(path)) fail(`missing surface ${file}`);
  }

  const actionsDir = join(root, "apps/server/src/actions");
  const actions = readdirSync(actionsDir).filter((name) => name.endsWith(".ts") && name !== "index.ts");
  if (actions.length === 0) fail("actions/ has no action modules");
}

console.log("check-structure: ok");
