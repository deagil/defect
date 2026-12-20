import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const workflowDir = join(root, "packages/api/src/workflows");
const actionDir = join(root, "packages/api/src/actions");

const banned = [
  {
    pattern: /\bnew Date\s*\(\s*\)/,
    message: "new Date() is banned in workflows and actions; read the time in a recorded step",
  },
  {
    pattern: /\bDate\.now\s*\(/,
    message: "Date.now() is banned in workflows and actions; use a recorded step or injected clock",
  },
  { pattern: /\bMath\.random\s*\(/, message: "Math.random() is banned in workflows and actions" },
  {
    pattern: /\bcrypto\.randomUUID\s*\(/,
    message: "crypto.randomUUID() is banned in workflows; generate ids in a recorded step",
  },
];

function walk(dir: string): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (path.endsWith(".ts")) out.push(path);
  }
  return out;
}

let failed = false;
for (const file of [...walk(workflowDir), ...walk(actionDir)]) {
  const source = readFileSync(file, "utf8");
  for (const rule of banned) {
    if (rule.pattern.test(source)) {
      console.error(`check-determinism: ${file}: ${rule.message}`);
      failed = true;
    }
  }
}

if (failed) process.exit(1);
console.log("check-determinism: ok");
