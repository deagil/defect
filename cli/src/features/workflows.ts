import { type Feature, server } from "./feature.js";

export const workflows: Feature = {
  name: "workflows",
  title: "Background workflows",
  summary: "Durable workflows started by actions or on a schedule",
  onByDefault: false,
  files: () => [
    server("src/core/workflow.ts"),
    server("src/core/replay.ts"),
    server("src/workflows"),
    server("tests/unit/workflow-histories.test.ts"),
    server("src/core/workflow-engine.ts"),
    server("tests/integration/cluster.test.ts"),
    server("tests/integration/workflow-recovery.test.ts"),
    server("tests/support/recovery-worker.ts"),
  ],
  regions: ({ manifest }) => [
    server("src/server.ts"),
    server("src/core/context.ts"),
    server("src/core/runner.ts"),
    server("tests/integration/runner.test.ts"),
    ...(manifest.multiTenant ? [server("tests/integration/org-guard.test.ts")] : []),
  ],
  env: () => `# With servers on more than one machine: each one's address as the others reach it, on a
# private network, and a secret of at least 32 random characters that every server shares.
# Requests between servers without it are refused. With one machine, leave all three unset.
# CLUSTER_HOST=10.0.0.5
# CLUSTER_PORT=34431
# CLUSTER_SECRET=
`,
};
