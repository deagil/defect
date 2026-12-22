import { type Feature, server } from "./feature.js";

export const mcp: Feature = {
  name: "mcp",
  title: "MCP tools for AI agents",
  summary: "An MCP endpoint at /mcp with a tool for every action",
  onByDefault: true,
  files: () => [
    server("src/surfaces/mcp.ts"),
    server("src/surfaces/mcp-auth.ts"),
    server("tests/integration/mcp-oauth.test.ts"),
  ],
  regions: ({ manifest }) => [
    server("src/server.ts"),
    server("src/auth.ts"),
    server("tests/integration/server.test.ts"),
    ...(manifest.multiTenant ? [server("tests/integration/tenancy.test.ts")] : []),
  ],
  serverPackages: () => ({
    dependencies: ["@better-auth/oauth-provider", "@modelcontextprotocol/server"],
    devDependencies: ["@modelcontextprotocol/client"],
  }),
};
