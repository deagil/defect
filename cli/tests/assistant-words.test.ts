import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";

const assistant = join(import.meta.dirname, "../templates/assistant-tanstack/src/assistant");

void it("shows nobody JSON", () => {
  const shown = readdirSync(assistant).filter((name) => name.endsWith(".tsx"));
  assert.ok(shown.includes("fields.tsx"));
  for (const name of shown)
    assert.doesNotMatch(readFileSync(join(assistant, name), "utf8"), /JSON\.stringify|<pre/, name);
});
