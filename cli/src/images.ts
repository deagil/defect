import type { AppManifest, WebTemplate } from "./features/feature.js";

/**
 * The Dockerfiles of an app: one for the server and one for the web app, each in the folder of what it runs.
 * Both are built from the app's root, because the packages are installed there.
 */

type Runtime = AppManifest["runtime"];

/** For new apps, and what CI installs. */
export const PNPM_VERSION = "10.33.4";

const base = (runtime: Runtime): string =>
  runtime === "bun"
    ? "FROM oven/bun:1.5.0-slim AS base"
    : `FROM node:26-slim AS base
RUN npm install --global pnpm@${PNPM_VERSION}`;

/** Without scripts, since the only one is what sets up git hooks. */
function install(runtime: Runtime, only?: "server" | "web"): string {
  const command = `${runtime === "bun" ? "bun" : "pnpm"} install --frozen-lockfile --ignore-scripts`;
  if (only === undefined) return command;
  return `${command} ${runtime === "bun" ? "--production" : "--prod"} --filter ./apps/${only}`;
}

/** Not root, so that a fault in the app reaches less. Both images come with this user. */
const user = (runtime: Runtime): string => `USER ${runtime === "bun" ? "bun" : "node"}`;

export const serverImage = (runtime: Runtime): string => `# The server. Build it from the app's root:
#   docker build --file apps/server/Dockerfile .
# It makes and changes its tables when it starts. docs/SPEC.md lists the settings it needs.
${base(runtime)}
WORKDIR /app
COPY . .
RUN ${install(runtime, "server")}

ENV NODE_ENV=production PORT=3001
EXPOSE 3001
${user(runtime)}
WORKDIR /app/apps/server
CMD ${runtime === "bun" ? '["bun", "src/index.ts"]' : '["node", "--import", "tsx", "src/index.ts"]'}
`;

/** Next.js writes the server's address into its build, so it is needed then. The other web app reads it at the start. */
function webBuild(runtime: Runtime, template: WebTemplate, webOnly: boolean): string {
  const command = `RUN ${runtime === "bun" ? "bun run build" : "pnpm build"}`;
  if (template !== "next" || webOnly) return command;
  return `# The server's address, such as http://server.internal:3001. Next.js writes it into the build.
ARG API_URL
RUN test -n "$API_URL" || { echo "Give the server's address: --build-arg API_URL=http://..."; exit 1; }
${command}`;
}

export function webImage(runtime: Runtime, template: WebTemplate, webOnly = false): string {
  const isNext = template === "next";
  const run = runtime === "bun" ? "bun" : "node";
  const settings =
    webOnly || isNext
      ? ""
      : "\n# At the start it needs API_URL, the server's address, such as http://server.internal:3001.";
  return `# The web app. Build it from the app's root:
#   docker build --file apps/web/Dockerfile ${isNext && !webOnly ? "--build-arg API_URL=http://server.internal:3001 " : ""}.${settings}
${base(runtime)}
WORKDIR /app
COPY . .

FROM base AS build
RUN ${install(runtime)}
WORKDIR /app/apps/web
${webBuild(runtime, template, webOnly)}

FROM base
RUN ${install(runtime, "web")}
COPY --from=build /app/apps/web/${isNext ? ".next" : "dist"} apps/web/${isNext ? ".next" : "dist"}

ENV NODE_ENV=production PORT=3000
EXPOSE 3000
${
  isNext
    ? `# Next.js keeps the pages and images it makes here.
RUN chown -R ${user(runtime).split(" ")[1]} apps/web/.next\n`
    : ""
}${user(runtime)}
WORKDIR /app/apps/web
CMD ${isNext ? `["${run}", "node_modules/next/dist/bin/next", "start"]` : `["${run}", "serve.ts"]`}
`;
}

/** What stays out of the images: secrets above all, and what is installed or built again inside them. */
export const DOCKERIGNORE = `**/.env
**/.env.*
.git
.github
**/node_modules
**/dist
**/.next
**/.tanstack
**/.storage
**/*.log
`;
