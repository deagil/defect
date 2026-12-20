import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { actionList } from "../src/actions/index.js";

const generated = join(dirname(fileURLToPath(import.meta.url)), "../src/generated");

describe("generated contracts", () => {
  it("projects every action into openapi and mcp tools", () => {
    const openapi = JSON.parse(readFileSync(join(generated, "openapi.json"), "utf8")) as {
      paths: Record<string, unknown>;
    };
    const mcp = JSON.parse(readFileSync(join(generated, "mcp-tools.json"), "utf8")) as {
      tools: Array<{ name: string }>;
    };
    for (const action of actionList) {
      expect(openapi.paths[`/actions/${action.name}`]).toBeTruthy();
      expect(mcp.tools.some((tool) => tool.name === action.name)).toBe(true);
    }
  });
});
