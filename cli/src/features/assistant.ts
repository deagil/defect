import { readdirSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "../place.js";
import { type Feature, server } from "./feature.js";

const TEMPLATE = "cli/templates/assistant-tanstack/src/assistant";
const SHELL = "cli/templates/shell-tanstack/src/shell";

export const assistant: Feature = {
  name: "assistant",
  title: "Assistant",
  summary: "A chat beside every page that reads it, works it and runs the app's actions, with Claude",
  onByDefault: false,
  requires: ["shell"],
  template: "tanstack",
  files: () => [
    server("src/core/assistant.ts"),
    server("src/core/assistant-chats.ts"),
    server("src/core/assistant-runs.ts"),
    server("src/db/assistant-schema.ts"),
    server("src/db/migrations/assistant"),
    server("src/integrations/assistant-model.ts"),
    server("src/surfaces/assistant.ts"),
    server("tests/integration/assistant.test.ts"),
    server("tests/support/model-provider.ts"),
    ...readdirSync(join(repoRoot, TEMPLATE))
      .toSorted()
      .map((name) => ({ from: `${TEMPLATE}/${name}`, to: `apps/web/src/assistant/${name}` })),
  ],
  regions: () => [
    server("src/db/schema.ts"),
    server("src/integrations/index.ts"),
    server("src/server.ts"),
    ...["commands.ts", "shell.tsx"].map((name) => ({ from: `${SHELL}/${name}`, to: `apps/web/src/shell/${name}` })),
  ],
  serverPackages: () => ({
    dependencies: ["@tanstack/ai", "@tanstack/ai-anthropic", "@tanstack/ai-effect", "@tanstack/ai-persistence"],
  }),
  webPackages: () => ({ "@tanstack/ai-client": "1.6.0" }),
  env: () => `# The assistant's model. Make a key at https://platform.claude.com. Until there is one, the assistant says
# so and the rest of the app works. What people ask, and what is on their page, is sent to Anthropic.
ANTHROPIC_API_KEY=
# Another of Claude's models. Without it, the one in src/integrations/assistant-model.ts.
# ASSISTANT_MODEL=
`,
  skills: ["assistant"],
};
