/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "no-surfaces-from-actions",
      comment: "actions must not import surfaces",
      severity: "error",
      from: { path: "packages/api/src/actions" },
      to: { path: "packages/api/src/surfaces" },
    },
    {
      name: "no-actions-from-integrations",
      comment: "integrations must not import actions or surfaces",
      severity: "error",
      from: { path: "packages/api/src/integrations" },
      to: { path: "packages/api/src/(actions|surfaces)" },
    },
    {
      name: "no-raw-sdk-outside-integrations",
      comment: "external SDKs may be imported only from integrations/",
      severity: "error",
      from: { path: "packages/api/src", pathNot: "packages/api/src/integrations" },
      to: { path: "node_modules/(stripe|resend|openai|@anthropic-ai)" },
    },
    {
      name: "web-no-api-internals",
      comment: "web may import only the generated client",
      severity: "error",
      from: { path: "packages/web" },
      to: {
        path: "packages/api/src",
        pathNot: "packages/api/src/generated",
      },
    },
    {
      name: "surfaces-no-integrations",
      comment: "surfaces call actions through the runner, not integrations",
      severity: "error",
      from: { path: "packages/api/src/surfaces" },
      to: { path: "packages/api/src/integrations" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
  },
};
