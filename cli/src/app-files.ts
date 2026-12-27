import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Context, type Feature, inPackage } from "./features/feature.js";
import { features, serverFeatures } from "./features/index.js";
import type { NewOptions } from "./index.js";
import { DOCKERIGNORE, PNPM_VERSION, serverImage } from "./images.js";
import { COMMAND, repoRoot } from "./place.js";
import { marker, region } from "./regions.js";

/** The two files that Defect writes and that features have a part of. */
export const ENV_FILE = ".env.example";
export const SERVICES_FILE = "compose.yaml";

const POSTGRES = `    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_USER: defect
          POSTGRES_PASSWORD: defect
          POSTGRES_DB: defect
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U defect"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
    env:
      DATABASE_URL: postgres://defect:defect@127.0.0.1:5432/defect
`;

function ciWorkflow(isBun: boolean, webOnly: boolean): string {
  const run = isBun ? "bun run" : "pnpm";
  const setup = isBun
    ? `      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 26
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.5.0
      - run: bun install --frozen-lockfile`
    : `      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm install --frozen-lockfile`;
  return `name: ci

on:
  pull_request:
  push:
    branches: [main]

concurrency:
  group: ci-\${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  quality-fast:
    name: quality:fast
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
${setup}
      - run: ${run} quality:fast

  quality-full:
    name: quality:full
    runs-on: ubuntu-latest
    timeout-minutes: 10
${webOnly ? "" : POSTGRES}    steps:
${setup}
      - run: ${run} quality:full

  # Make this the required check on main. It fails if either job fails, is cancelled or is skipped.
  required:
    name: required
    runs-on: ubuntu-latest
    timeout-minutes: 2
    needs: [quality-fast, quality-full]
    if: always()
    steps:
      - run: |
          test "\${{ needs.quality-fast.result }}" = "success"
          test "\${{ needs.quality-full.result }}" = "success"
`;
}

function lefthook(isBun: boolean): string {
  const exec = isBun ? "bunx" : "pnpm exec";
  return `pre-commit:
  commands:
    format:
      run: ${isBun ? "bun fmt" : "pnpm exec oxfmt --no-error-on-unmatched-pattern"} {staged_files}
      stage_fixed: true
    lint:
      glob: "*.{ts,tsx}"
      run: ${exec} oxlint --type-aware -c checks/oxlintrc.json {staged_files}

pre-push:
  commands:
    quality-fast:
      run: ${isBun ? "bun run" : "pnpm"} quality:fast
`;
}

/**
 * The port of the app's own Postgres. It comes from the name, so that apps running at the same time
 * have different ones, and everyone working on an app has the same.
 */
const postgresPort = (name: string): number =>
  15_432 + (createHash("sha256").update(name).digest().readUInt16BE() % 1000);

const databaseUrl = (name: string): string => `postgres://defect:defect@127.0.0.1:${postgresPort(name)}/${name}`;

/** Each feature's part of a file: its text if it is on, and a marker if not. A new app gets its web app last. */
function featureParts(options: NewOptions, part: (feature: Feature, context: Context) => string | undefined): string {
  const { name, runtime, multiTenant = false } = options;
  const context = { app: options.dir, manifest: { name, runtime, multiTenant, features: {} }, options: {} };
  return features
    .map((feature) => {
      const text = part(feature, context);
      if (text === undefined) return "";
      return feature.name === "web" ? marker("web") : text;
    })
    .join("");
}

/** A feature's part of .env.example. */
export const envRegion = (feature: Feature, context: Context): string | undefined =>
  feature.env && region(feature.name, feature.env(context));

/** A feature's part of compose.yaml. */
export const serviceRegion = (feature: Feature, context: Context): string | undefined =>
  feature.service && region(feature.name, feature.service(context), "  ");

/** Puts a feature's part after the last service of a compose.yaml that has no place for it yet. */
export function addService(text: string, part: string): string {
  const lines = text.split("\n");
  const services = lines.indexOf("services:");
  if (services === -1) throw new Error(`${SERVICES_FILE} has no "services:" line to put the service under`);
  const next = lines.findIndex((line, index) => index > services && /^[^\s#]/.test(line));
  const end = next === -1 ? lines.length : next;
  return [...lines.slice(0, end), ...part.trimEnd().split("\n"), ...lines.slice(end)].join("\n");
}

/** A Postgres for development, at the address .env.example has, and what the features need. */
const compose = (
  options: NewOptions,
): string => `# What the app needs besides itself, for development. The dev script starts everything here.
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_USER: defect
      POSTGRES_PASSWORD: defect
      POSTGRES_DB: ${options.name}
    ports:
      - 127.0.0.1:${postgresPort(options.name)}:5432
    volumes:
      - postgres:/var/lib/postgresql/data
    healthcheck:
      # Over the network, because the first start runs a temporary server that only answers inside.
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "defect", "-d", "${options.name}"]
      interval: 1s
      retries: 30
${featureParts(options, serviceRegion)}volumes:
  postgres:
`;

const GITIGNORE = `node_modules/
dist/
.output/
.next/
.tanstack/
next-env.d.ts
.env
.env.*
!.env.example
*.log
*.tsbuildinfo
.DS_Store
`;

const ADMIN_ENV = `# Gives the admin role to whoever signed up with this address, when the server starts.
# Sign up first, start the server once, then unset it.
# ADMIN_EMAIL=you@example.com
`;

/** The app's settings, then each feature's. In a multi-tenant app, whoever creates an organisation is its admin. */
const envExample = (options: NewOptions): string => `DATABASE_URL=${databaseUrl(options.name)}
# The address people open in the browser. Signing in from any other is refused.
BETTER_AUTH_URL=http://localhost:3000
# At least 32 random characters. Required unless DEFECT_ENV=development.
BETTER_AUTH_SECRET=
# Never set this to development on a server other people can reach.
DEFECT_ENV=development
# Proxies in front of the server, as addresses or networks, comma separated. Without this, everyone
# behind a proxy counts as one address, and shares its rate limits.
# TRUSTED_PROXIES=10.0.0.0/8
${options.multiTenant ? "" : ADMIN_ENV}${featureParts(options, envRegion)}`;

function rootPackage(options: NewOptions): string {
  const isBun = options.runtime === "bun";
  const runner = isBun ? "bun" : "tsx";
  const api = (script: string) => inPackage(options.runtime, "server", script);
  const { name, runtime, multiTenant = false, webOnly = false } = options;
  const context = { app: options.dir, manifest: { name, runtime, multiTenant, features: {} }, options: {} };
  // Those of every server feature, as with their files. Making the app then removes the ones it leaves out.
  const featureScripts = serverFeatures().map((each) => each.scripts?.(context));
  const programs = webOnly
    ? { dev: inPackage(runtime, "web", "dev"), build: inPackage(runtime, "web", "build") }
    : {
        dev: `${runner} scripts/dev.ts`,
        "dev:server": api("dev"),
        "dev:studio": api("db:studio"),
        services: `${runner} scripts/dev.ts --services`,
        start: api("start"),
        "db:migrate": api("db:migrate"),
        grant: api("grant"),
        "spec:generate": api("spec:generate"),
      };
  const manifest = {
    name: options.name,
    private: true,
    ...(isBun ? { workspaces: ["apps/*"] } : {}),
    type: "module",
    scripts: {
      ...programs,
      format: isBun ? "bun fmt ." : "oxfmt .",
      "quality:fast": `${runner} checks/scripts/quality.ts fast`,
      "quality:full": `${runner} checks/scripts/quality.ts full`,
      prepare: `${runner} checks/scripts/install-hooks.ts`,
      ...(webOnly ? {} : Object.assign({}, ...featureScripts)),
    },
    devDependencies: {
      "@interfere/landmines": "0.4.0",
      "@types/node": "22.19.1",
      "dependency-cruiser": "18.9.1",
      knip: "6.57.0",
      lefthook: "2.3.3",
      // Bun apps format with bun fmt, which reads the same .oxfmtrc.json.
      ...(isBun ? {} : { oxfmt: "0.83.0" }),
      oxlint: "1.98.0",
      "oxlint-tsgolint": "7.1.2000",
      ...(isBun ? {} : { tsx: "4.21.0" }),
      typescript: "7.1.2",
    },
    // Last, where oxfmt and bun fmt sort it, so a new app is already formatted.
    ...(isBun ? {} : { packageManager: `pnpm@${PNPM_VERSION}` }),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function readme(options: NewOptions): string {
  const run = options.runtime === "bun" ? "bun" : "pnpm";
  const access = options.multiTenant
    ? `This app is multi-tenant: every row belongs to one organisation, and organisations never see each other's.
Signed-in users can do nothing until they belong to one. Create one with
\`POST /api/auth/organization/create\`, and you are its admin. Invite people with the \`org.invite\` action.

Actions declare permissions, roles hold permissions, and people hold roles, separately in each organisation.
The roles an organisation starts with are in \`apps/server/src/roles.ts\`. Manage them with the \`roles.list\`,
\`roles.save\`, \`roles.assign\`, \`roles.unassign\` and \`org.setRole\` actions. Nobody can give out a permission
they do not hold.`
    : `Signed-in users can do nothing until they hold a role. Actions declare permissions, roles hold permissions,
and people hold roles. The roles an app starts with are in \`apps/server/src/roles.ts\`: admin holds every
permission.

Make yourself admin: sign up, then run \`${run} grant you@example.com\` (or set \`ADMIN_EMAIL\` and restart).
After that, manage roles with the \`roles.list\`, \`roles.save\`, \`roles.assign\` and \`roles.unassign\` actions.
Nobody can give out a permission they do not hold.`;
  return `# ${options.name}

Made with \`defect new\` (runtime: ${options.runtime}).

The server is written with [Effect](https://effect.website). Its versions are pinned, because the Effect modules used for
HTTP, SQL and workflows are still marked unstable. Upgrade them deliberately.

## Start

1. Run \`${options.runtime === "bun" ? "bun" : "pnpm"} install\`.
2. Open Docker, and run \`${run} dev\`, and open http://localhost:3000${options.features.includes("docs") ? ". The API reference is at /docs" : ""}.

\`dev\` starts everything: the services in \`compose.yaml\`, which is the database, then the app and
[Drizzle Studio](https://local.drizzle.studio) to look at the data. The services keep running after it stops, until
\`docker compose stop\`. To use a Postgres of your own instead, set \`DATABASE_URL\` in \`.env\`. Any other services still
start.
${options.web === "none" ? "" : `\nTo work on pages that need no data, run \`${run} run dev:web\`. It starts only the web app, without Docker.\n`}
In this folder, this adds a feature. \`remove\` takes one out, and \`features\` lists them:

\`\`\`sh
${COMMAND} add workflows
\`\`\`

## Who can do what

${access}

## Check your work

- \`${run} quality:fast\` runs before every push. It needs no database.
- \`${run} quality:full\` adds the integration tests, which need Postgres. \`${run} services\` starts it if \`dev\` is not running. CI runs both.

Make the \`required\` CI job a required check on \`main\`.
`;
}

/** The README of an app that is only a web app. */
function webOnlyReadme(options: NewOptions): string {
  const run = options.runtime === "bun" ? "bun" : "pnpm";
  const page = options.web === "next" ? "apps/web/app/page.tsx" : "apps/web/src/routes/index.tsx";
  return `# ${options.name}

A web app made with \`defect new --web-only\` (${options.web === "next" ? "Next.js" : "TanStack Start"}, runtime: ${options.runtime}). It has no server, database or sign-in from Defect.

## Start

1. Run \`${run} install\`.
2. Run \`${run} dev\`, and open http://localhost:3000. The page is \`${page}\`.

Add components with shadcn, in \`apps/web\`:

\`\`\`sh
${options.runtime === "bun" ? "bunx --bun" : "pnpm exec"} shadcn add dialog
\`\`\`

\`components/flow\` has a component for anything done in steps, such as onboarding. \`docs/SPEC.md\` shows how to use it.

## Check your work

- \`${run} quality:fast\` runs before every push.
- \`${run} quality:full\` adds a second type check and the build. CI runs both.

Make the \`required\` CI job a required check on \`main\`.
`;
}

/** Files every app has that depend on its options, by path from the app root. */
// Read by oxfmt and by bun fmt, so both runtimes format the same way.
const FORMAT_CONFIG = `{
  "printWidth": 120
}
`;

const FORMAT_IGNORE = `# Read by oxfmt and bun fmt. Generated files are compared against the generator's output.
**/generated/
**/routeTree.gen.ts
pnpm-lock.yaml
bun.lock
`;

export function appFiles(options: NewOptions): Record<string, string> {
  const isBun = options.runtime === "bun";
  const { webOnly = false } = options;
  return {
    ".oxfmtrc.json": FORMAT_CONFIG,
    ".prettierignore": FORMAT_IGNORE,
    ".github/workflows/ci.yml": ciWorkflow(isBun, webOnly),
    ".gitignore": GITIGNORE,
    ".dockerignore": DOCKERIGNORE,
    "README.md": webOnly ? webOnlyReadme(options) : readme(options),
    ...(webOnly
      ? {}
      : {
          [ENV_FILE]: envExample(options),
          [SERVICES_FILE]: compose(options),
          "apps/server/Dockerfile": serverImage(options.runtime),
          "scripts/dev.ts": readFileSync(join(repoRoot, "cli/templates/app/dev.ts"), "utf8"),
        }),
    "lefthook.yml": lefthook(isBun),
    "package.json": rootPackage(options),
    ...(isBun ? {} : { "pnpm-workspace.yaml": "packages:\n  - apps/*\n" }),
  };
}
