const src = "^apps/server/src";
// TanStack Router generates this file and imports the router from it for types.
const generatedRoutes = "routeTree\\.gen\\.ts$";

/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "actions-stay-inside",
      comment:
        "Actions hold a database transaction, so they must not call vendors or surfaces. Start a workflow and call the vendor from a step.",
      severity: "error",
      from: { path: `${src}/actions` },
      to: { path: `${src}/(surfaces|integrations)` },
    },
    {
      name: "access-rules-are-data",
      comment: "Access rules say who may touch a table, using its columns and nothing else.",
      severity: "error",
      from: { path: `${src}/access` },
      to: { path: `${src}/(actions|services|surfaces|integrations|workflows)` },
    },
    {
      name: "services-stay-inside",
      comment:
        "Services run inside an action's transaction, so the rules for actions hold for them too. " +
        "Call a vendor from a workflow step.",
      severity: "error",
      from: { path: `${src}/services` },
      to: { path: `${src}/(actions|surfaces|integrations|workflows)` },
    },
    {
      name: "database-through-the-runner",
      comment: "Yield Db or ReadDb from core/context.ts. The client in db/ has no transaction and no change log.",
      severity: "error",
      from: { path: `${src}/(actions|services)` },
      to: { path: `${src}/db/(client|migrate)\\.ts$` },
    },
    {
      name: "integrations-stay-at-the-edge",
      comment: "Integrations know about a vendor and core, nothing else.",
      severity: "error",
      from: { path: `${src}/integrations` },
      to: { path: `${src}/(actions|services|surfaces|workflows|db)` },
    },
    {
      name: "surfaces-go-through-actions",
      comment: "Surfaces run actions through the runner. They do not touch integrations or workflows.",
      severity: "error",
      from: { path: `${src}/surfaces` },
      to: { path: `${src}/(integrations|workflows)` },
    },
    {
      name: "workflows-go-through-actions",
      comment: "Workflows change data with actionStep, which keeps the audit log complete.",
      severity: "error",
      from: { path: `${src}/workflows` },
      to: { path: `${src}/(actions|surfaces|db)` },
    },
    {
      name: "core-does-not-know-the-app",
      comment: "Core is the same in every app. Only the generator reads the action list.",
      severity: "error",
      from: { path: `${src}/core`, pathNot: `${src}/core/generate\\.ts$` },
      to: { path: `${src}/(access|actions|services|surfaces|workflows|integrations)` },
    },
    {
      name: "vendors-only-in-integrations",
      comment: "Vendor SDKs and HTTP clients may be imported only from integrations/.",
      severity: "error",
      from: { path: src, pathNot: `${src}/integrations` },
      to: {
        path: "node_modules/(stripe|resend|openai|@anthropic-ai|@aws-sdk|twilio|axios|got|ky|undici|node-fetch)(/|$)",
      },
    },
    {
      name: "web-uses-the-client",
      comment: "The web app may import only the generated client.",
      severity: "error",
      from: { path: "^apps/web" },
      to: { path: src, pathNot: `${src}/generated/client\\.ts$` },
    },
    {
      name: "no-cycles",
      comment: "Break the cycle by moving the shared part down.",
      severity: "error",
      from: { pathNot: generatedRoutes },
      to: { circular: true, viaNot: generatedRoutes },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(node_modules|dist|\\.next|\\.output|\\.tanstack)/" },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
  },
};
