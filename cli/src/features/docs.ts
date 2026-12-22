import { type Feature, server } from "./feature.js";

export const docs: Feature = {
  name: "docs",
  title: "API reference page",
  summary: "An API reference page at /docs, built from openapi.json",
  onByDefault: true,
  files: () => [server("src/surfaces/docs-page.ts")],
  regions: () => [server("src/surfaces/http.ts"), server("tests/integration/server.test.ts")],
};
