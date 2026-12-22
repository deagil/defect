import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMAND, repoRoot } from "./place.js";
import type { NewOptions, Runtime } from "./index.js";

const POSTGRES = `    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_USER: dstack
          POSTGRES_PASSWORD: dstack
          POSTGRES_DB: dstack
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U dstack"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
    env:
      DATABASE_URL: postgres://dstack:dstack@127.0.0.1:5432/dstack
`;

function ciWorkflow(isBun: boolean): string {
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
${POSTGRES}    steps:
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

const USUAL_URL = "postgres://dstack:dstack@127.0.0.1:5432/dstack";
const databaseUrl = (name: string): string => `postgres://dstack:dstack@127.0.0.1:${postgresPort(name)}/${name}`;

/** A Postgres for development, at the address .env.example has. */
const compose = (
  name: string,
): string => `# What the app needs besides itself, for development. The dev script starts everything here.
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_USER: dstack
      POSTGRES_PASSWORD: dstack
      POSTGRES_DB: ${name}
    ports:
      - 127.0.0.1:${postgresPort(name)}:5432
    volumes:
      - postgres:/var/lib/postgresql/data
    healthcheck:
      # Over the network, because the first start runs a temporary server that only answers inside.
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "dstack", "-d", "${name}"]
      interval: 1s
      retries: 30
volumes:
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

const ENV_EXAMPLE = `DATABASE_URL=postgres://dstack:dstack@127.0.0.1:5432/dstack
# The address people open in the browser. Signing in from any other is refused.
BETTER_AUTH_URL=http://localhost:3000
# At least 32 random characters. Required unless DSTACK_ENV=development.
BETTER_AUTH_SECRET=
# Never set this to development on a server other people can reach.
DSTACK_ENV=development
`;

const ADMIN_ENV = `# Gives the admin role to whoever signed up with this address, when the server starts.
# Sign up first, start the server once, then unset it.
# ADMIN_EMAIL=you@example.com
`;

const CLUSTER_ENV = `# With servers on more than one machine: each one's address as the others reach it, on a
# private network, and a secret of at least 32 random characters that every server shares.
# Requests between servers without it are refused. With one machine, leave all three unset.
# CLUSTER_HOST=10.0.0.5
# CLUSTER_PORT=34431
# CLUSTER_SECRET=
`;

const PASSKEY_ENV = `
# Passkeys belong to the site at BETTER_AUTH_URL. List any other origin that offers them,
# such as a web app on its own domain, comma separated.
PASSKEY_ORIGINS=
`;

const WEB_ENV = `# The web app is on port 3000 and passes requests on to the server here. Without a web app, the
# server has port 3000 itself.
PORT=3001
`;

/**
 * Features take their settings in and out of .env.example, such as the origins for passkeys. A new app
 * starts without a web app, which is added last.
 */
export function envExample(multiTenant = false, web = false): string {
  const workflows = `# dstack:feature workflows\n${CLUSTER_ENV}# dstack:end workflows\n`;
  // In a multi-tenant app, whoever creates an organisation is its admin.
  const admin = multiTenant ? "" : ADMIN_ENV;
  const webPort = web ? `# dstack:feature web\n${WEB_ENV}# dstack:end web\n` : "# dstack:feature web (off)\n";
  return `${ENV_EXAMPLE}${webPort}${admin}${workflows}# dstack:feature passkeys\n${PASSKEY_ENV}# dstack:end passkeys\n`;
}

/** Runs a script of one package of the app, from its root. */
export const inPackage = (runtime: Runtime, folder: string, script: string): string =>
  runtime === "bun" ? `bun run --cwd apps/${folder} ${script}` : `pnpm --filter ./apps/${folder} ${script}`;

function rootPackage(options: NewOptions): string {
  const isBun = options.runtime === "bun";
  const runner = isBun ? "bun" : "tsx";
  const api = (script: string) => inPackage(options.runtime, "server", script);
  const manifest = {
    name: options.name,
    private: true,
    ...(isBun ? { workspaces: ["apps/*"] } : {}),
    type: "module",
    scripts: {
      dev: `${runner} scripts/dev.ts`,
      "dev:server": api("dev"),
      "dev:studio": api("db:studio"),
      services: `${runner} scripts/dev.ts --services`,
      start: api("start"),
      "db:migrate": api("db:migrate"),
      grant: api("grant"),
      "spec:generate": api("spec:generate"),
      format: isBun ? "bun fmt ." : "oxfmt .",
      "quality:fast": `${runner} checks/scripts/quality.ts fast`,
      "quality:full": `${runner} checks/scripts/quality.ts full`,
      prepare: `${runner} checks/scripts/install-hooks.ts`,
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
    ...(isBun ? {} : { packageManager: "pnpm@10.33.4" }),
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

Made with \`dstack new\` (runtime: ${options.runtime}).

The server is written with [Effect](https://effect.website). Its versions are pinned, because the Effect modules used for
HTTP, SQL and workflows are still marked unstable. Upgrade them deliberately.

## Start

1. Run \`${options.runtime === "bun" ? "bun" : "pnpm"} install\`.
2. Open Docker, and run \`${run} dev\`, and open http://localhost:3000${options.features.includes("docs") ? ". The API reference is at /docs" : ""}.

\`dev\` starts everything: the services in \`compose.yaml\`, which is the database, then the app and
[Drizzle Studio](https://local.drizzle.studio) to look at the data. The services keep running after it stops, until
\`docker compose stop\`. To use a Postgres of your own instead, set \`DATABASE_URL\` in \`.env\`.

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
  return {
    ".oxfmtrc.json": FORMAT_CONFIG,
    ".prettierignore": FORMAT_IGNORE,
    ".env.example": envExample(options.multiTenant).replace(USUAL_URL, databaseUrl(options.name)),
    ".github/workflows/ci.yml": ciWorkflow(isBun),
    ".gitignore": GITIGNORE,
    "README.md": readme(options),
    "compose.yaml": compose(options.name),
    "scripts/dev.ts": readFileSync(join(repoRoot, "cli/templates/app/dev.ts"), "utf8"),
    "lefthook.yml": lefthook(isBun),
    "package.json": rootPackage(options),
    ...(isBun ? {} : { "pnpm-workspace.yaml": "packages:\n  - apps/*\n" }),
  };
}
