import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const apiRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("structure", () => {
  it("keeps the required api folders", () => {
    for (const folder of ["core", "actions", "workflows", "surfaces", "integrations", "generated"]) {
      expect(existsSync(join(apiRoot, "src", folder))).toBe(true);
    }
  });
});
