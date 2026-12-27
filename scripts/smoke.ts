// Makes an app the way a person would, then runs its full gate:
//   tsx scripts/smoke.ts --web none --runtime node [--without docs] [--round-trip mcp] [--docker] [--shadcn]
// With --round-trip, it then removes each feature named, runs the full gate again, adds them back,
// and checks every file but the lockfile is exactly as it was.
// With a web app, it then starts the app and signs in through it, so ports 3000 and 3001 must be free.
// With --update-from COMMIT, that past version of Defect makes the app, and defect update brings it up to date.
// It uses Defect as npx gets it from GitHub: packed, with only what `files` names, and installed elsewhere.
// With --web-only, there is no server to sign in to, so it only opens the page. That needs no database.
// With --docker, the app starts its own database, as on a computer. Without, it gets one at DATABASE_URL.
// With --shadcn, it first adds every shadcn component, so the gate runs on them too. That needs
// the internet.
// With --images, it builds the app's two images and signs in through them, as in production. That needs Docker.
// Needs DATABASE_URL, except with --web-only.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { usualFeatures } from "../cli/src/ask.js";
import type { NewOptions, Web } from "../cli/src/index.js";
import { findVersion, history, makeWith } from "../cli/src/versions.js";

const args = process.argv.slice(2);
const webs: Web[] = ["tanstack", "next", "none"];
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const tool = flag("--runtime") === "bun" ? "bun" : "pnpm";
const roundTrip = (flag("--round-trip") ?? "").split(",").filter(Boolean);
const updateFrom = flag("--update-from");
const docker = args.includes("--docker");
const webOnly = args.includes("--web-only");
const newArgs = args.filter(
  (arg, index) =>
    !["--docker", "--images", "--shadcn", "--round-trip", "--update-from"].includes(arg) &&
    !["--round-trip", "--update-from"].includes(args[index - 1] ?? ""),
);
const folder = mkdtempSync(join(tmpdir(), "defect-smoke-"));
const app = join(folder, "smoke-app");
const cli = join(folder, "defect/node_modules/defect-repo/cli/dist/index.js");

function run(command: string, commandArgs: string[], cwd: string): void {
  console.log(`> ${command} ${commandArgs.join(" ")}`);
  const result = spawnSync(command, commandArgs, { cwd, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`failed. The app is in ${app}`);
    process.exit(1);
  }
}

/** A page that asks the API for something on the web app's server. Only TanStack apps can have one. */
const routes = join(app, "apps/web/src/routes");
const pageWithData = args.includes("tanstack") && !webOnly;
const PAGE_WITH_DATA = `import { createFileRoute } from "@tanstack/react-router";
import { api } from "@/lib/api";

export const Route = createFileRoute("/smoke")({
  loader: () => api.call("health.get", { ping: "drawn-with-data" }),
  component: () => {
    const answer = Route.useLoaderData();
    return <p>{answer.ok ? answer.value.ping : answer.error.message}</p>;
  },
});
`;

async function checkPageWithData(page: Response): Promise<void> {
  if (!/<p>drawn-with-data<\/p>/.test(await page.text())) throw new Error("a page came without the data it asks for");
}

/**
 * Starts the whole app with `dev`, and signs up and in from the web app's own address, as a browser
 * does. The server refuses a sign-in from an address it does not know.
 */
async function signInThroughTheWebApp(): Promise<void> {
  const site = "http://localhost:3000";
  const url = new URL(process.env.DATABASE_URL ?? "");
  const database = `defect_smoke_${Date.now()}`;
  const sql = (statement: string) => {
    const script = `const pg = (await import("pg")).default; const c = new pg.Client(process.env.DATABASE_URL); await c.connect(); await c.query(${JSON.stringify(statement)}); await c.end();`;
    run(
      tool === "bun" ? "bun" : "node",
      [...(tool === "bun" ? [] : ["--input-type=module"]), "-e", script],
      join(app, "apps/server"),
    );
  };
  if (!docker) sql(`CREATE DATABASE ${database}`);
  if (pageWithData) writeFileSync(join(routes, "smoke.tsx"), PAGE_WITH_DATA);
  url.pathname = `/${database}`;
  const { DATABASE_URL: _shared, ...env } = process.env;
  console.log(`> ${tool} dev`);
  const dev = spawn(tool, ["dev"], {
    cwd: app,
    env: docker ? env : { ...env, DATABASE_URL: url.href },
    stdio: "inherit",
    detached: true,
  });
  try {
    const send = (path: string, options: { body?: string; cookie?: string } = {}) =>
      // As the browser would ask, from outside the app.
      // oxlint-disable-next-line no-restricted-globals
      fetch(`${site}${path}`, {
        method: options.body ? "POST" : "GET",
        headers: { "content-type": "application/json", origin: site, cookie: options.cookie ?? "" },
        ...(options.body ? { body: options.body } : {}),
      });
    const deadline = Date.now() + 120_000;
    while (
      !(await send("/api/v1/health?ping=x").then(
        (answer) => answer.ok,
        () => false,
      ))
    ) {
      if (dev.exitCode !== null) throw new Error("`dev` stopped by itself");
      if (Date.now() > deadline) throw new Error("the app did not start within two minutes");
      await delay(500);
    }
    const page = await send("/");
    if (!page.ok || !(await page.text()).includes("<html")) throw new Error("the web app does not answer on port 3000");
    if (pageWithData) await checkPageWithData(await send("/smoke"));
    // It draws its steps on the server too, so the first is there before any script runs.
    const signInPage = await send("/sign-in");
    if (!(await signInPage.text()).includes('type="email"')) throw new Error("/sign-in does not ask for an email");
    const person = JSON.stringify({ email: "a@example.com", password: "a-long-password", name: "A" });
    for (const path of ["/api/auth/sign-up/email", "/api/auth/sign-in/email"]) {
      const answer = await send(path, { body: person });
      if (!answer.ok) throw new Error(`${path} answered ${answer.status}: ${await answer.text()}`);
      const cookie = answer.headers
        .getSetCookie()
        .map((each) => each.split(";")[0])
        .join("; ");
      const session = await send("/api/auth/get-session", { cookie });
      if (!(await session.text()).includes("a@example.com")) throw new Error(`${path} did not sign the person in`);
    }
    for (const path of ["/docs", "/openapi.json"]) {
      const expected = args.join(" ").includes("--without docs") && path === "/docs" ? 404 : 200;
      const { status } = await send(path);
      if (status !== expected) throw new Error(`${path} answered ${status}, not ${expected}`);
    }
    // oxlint-disable-next-line no-restricted-globals -- Drizzle Studio is a program of its own, on its own port.
    await fetch("http://127.0.0.1:4983").catch(() => {
      throw new Error("Drizzle Studio does not answer on port 4983");
    });
    console.log("pass  signing in through the web app");
  } catch (error) {
    console.error(`FAIL  signing in through the web app: ${String(error)}\nThe app is in ${app}`);
    process.exitCode = 1;
  } finally {
    // The whole group: the package manager, the web app and the server.
    if (dev.pid && dev.exitCode === null) {
      process.kill(-dev.pid, "SIGTERM");
      await once(dev, "exit");
    }
    if (docker) run("docker", ["compose", "down", "--volumes"], app);
    else sql(`DROP DATABASE ${database} WITH (FORCE)`);
  }
}

// As the browser would ask, from outside the app.
// oxlint-disable-next-line no-restricted-globals
const openPage = () => fetch("http://localhost:3000/").catch(() => undefined);

/** Starts an app that is only a web app with `dev`, and asks for its page. It has to need nothing else. */
async function openTheWebApp(): Promise<void> {
  const { DATABASE_URL: _unused, ...env } = process.env;
  console.log(`> ${tool} dev`);
  const dev = spawn(tool, ["dev"], { cwd: app, env, stdio: "inherit", detached: true });
  try {
    const deadline = Date.now() + 120_000;
    let page = await openPage();
    while (!page) {
      if (dev.exitCode !== null) throw new Error("`dev` stopped by itself");
      if (Date.now() > deadline) throw new Error("the app did not start within two minutes");
      await delay(500);
      page = await openPage();
    }
    if (!page.ok || !(await page.text()).includes("smoke-app")) throw new Error(`its page answered ${page.status}`);
    console.log("pass  opening the web app");
  } catch (error) {
    console.error(`FAIL  opening the web app: ${String(error)}\nThe app is in ${app}`);
    process.exitCode = 1;
  } finally {
    if (dev.pid && dev.exitCode === null) {
      process.kill(-dev.pid, "SIGTERM");
      await once(dev, "exit");
    }
  }
}

const quietly = (...dockerArgs: string[]) => spawnSync("docker", dockerArgs, { stdio: "ignore" });

/** Builds the images and runs them beside a Postgres, with only the web app open to this computer. */
async function signInThroughTheImages(): Promise<void> {
  const name = `defect-smoke-${Date.now()}`;
  const site = "http://localhost:3000";
  const start = (part: string, ...rest: string[]) =>
    run(
      "docker",
      ["run", "--detach", "--name", `${name}-${part}`, "--network", name, "--network-alias", part, ...rest],
      app,
    );
  const url = "http://server:3001";
  run("docker", ["build", "--file", "apps/server/Dockerfile", "--tag", `${name}-server`, "."], app);
  run(
    "docker",
    ["build", "--file", "apps/web/Dockerfile", "--build-arg", `API_URL=${url}`, "--tag", `${name}-web`, "."],
    app,
  );
  try {
    run("docker", ["network", "create", name], app);
    start("postgres", "--env", "POSTGRES_PASSWORD=defect", "postgres:16");
    const settings = {
      DATABASE_URL: "postgres://postgres:defect@postgres/postgres",
      BETTER_AUTH_SECRET: "only-for-this-test-".repeat(3),
      BETTER_AUTH_URL: site,
      // So that it needs no real email provider.
      DEFECT_ENV: "development",
    };
    const env = Object.entries(settings).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    // It stops if Postgres is not ready yet, as a host would find, and is started again.
    start("server", "--restart", "on-failure", ...env, `${name}-server`);
    start("web", "--publish", "3000:3000", "--env", `API_URL=${url}`, `${name}-web`);
    const send = (path: string, body?: string) =>
      // As the browser would ask, from outside the app.
      // oxlint-disable-next-line no-restricted-globals
      fetch(`${site}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", origin: site },
        ...(body ? { body } : {}),
      });
    const deadline = Date.now() + 60_000;
    const isUp = () =>
      send("/api/v1/health?ping=x").then(
        ({ ok }) => ok,
        () => false,
      );
    while (!(await isUp())) {
      if (Date.now() > deadline) throw new Error("the images did not answer within a minute");
      await delay(500);
    }
    if (pageWithData) await checkPageWithData(await send("/smoke"));
    const page = await send("/sign-in");
    if (!(await page.text()).includes('type="email"')) throw new Error("/sign-in does not ask for an email");
    const person = JSON.stringify({ email: "a@example.com", password: "a-long-password", name: "A" });
    const joined = await send("/api/auth/sign-up/email", person);
    if (!joined.ok) throw new Error(`signing up answered ${joined.status}: ${await joined.text()}`);
    console.log("pass  signing in through the images");
  } catch (error) {
    for (const part of ["server", "web"]) run("docker", ["logs", "--tail", "40", `${name}-${part}`], app);
    console.error(`FAIL  signing in through the images: ${String(error)}\nThe app is in ${app}`);
    process.exitCode = 1;
  } finally {
    quietly("rm", "--force", "--volumes", ...["postgres", "server", "web"].map((part) => `${name}-${part}`));
    quietly("network", "rm", name);
    quietly("rmi", `${name}-server`, `${name}-web`);
  }
}

const install = () => run(tool, tool === "bun" ? ["install"] : ["install", "--no-frozen-lockfile"], app);
const commit = () => {
  run("git", ["add", "--all"], app);
  run("git", ["-c", "user.name=smoke", "-c", "user.email=smoke@example.com", "commit", "--quiet", "-m", "app"], app);
};
const gate = () => run(tool, ["run", "quality:full"], app);

const listed = (name: string) => (flag(name) ?? "").split(",").filter(Boolean);

/** Makes the app with this version of Defect, and does the next steps it prints. */
function makeNew(): void {
  const made = spawnSync("node", [cli, "new", "--name", "smoke-app", "--dir", app, ...newArgs], {
    cwd: folder,
    encoding: "utf8",
    stdio: ["inherit", "pipe", "inherit"],
  });
  console.log(made.stdout);
  if (made.status !== 0) process.exit(1);
  // They name this if a feature brings actions.
  if (!made.stdout.includes("spec:generate")) return;
  install();
  run(tool, ["run", "spec:generate"], app);
}

/** Makes the app with a past version of Defect, changes it a little, and updates it. */
function makeAndUpdate(version: string): void {
  // From this repository and not packed, because the history of Defect is needed.
  const here = join(import.meta.dirname, "../cli/dist/index.js");
  const gitDir = history(folder);
  const options: NewOptions = {
    name: "smoke-app",
    dir: app,
    web: webs.find((each) => each === flag("--web")) ?? "none",
    runtime: tool === "bun" ? "bun" : "node",
    features: [...usualFeatures, ...listed("--with")].filter((name) => !listed("--without").includes(name)),
    multiTenant: args.includes("--multi-tenant"),
    ...(webOnly ? { webOnly } : {}),
  };
  makeWith(gitDir, findVersion(gitDir, version), options, folder);
  const migration = join(app, "apps/server/src/db/migrations/0002_comment.sql");
  writeFileSync(migration, "COMMENT ON SCHEMA public IS 'The app''s own';\n");
  install();
  commit();
  const updated = spawnSync("node", [here, "update", "--from", version], {
    cwd: app,
    encoding: "utf8",
    stdio: ["inherit", "pipe", "inherit"],
  });
  console.log(updated.stdout);
  if (updated.status !== 0) process.exit(1);
  install();
  run(tool, ["run", "spec:generate"], app);
  // It names this if pages came or went.
  if (updated.stdout.includes("apps/web build")) run(tool, ["run", "build"], join(app, "apps/web"));
  commit();
  const again = spawnSync("node", [here, "update"], { cwd: app, encoding: "utf8" });
  if (!again.stdout.includes("Already up to date")) {
    console.error(`Updating again did something:\n${again.stdout}${again.stderr}`);
    process.exit(1);
  }
}

const packed = join(folder, "defect");
mkdirSync(packed);
run("npm", ["pack", "--silent", "--pack-destination", packed], join(import.meta.dirname, ".."));
const archive = readdirSync(packed).find((file) => file.endsWith(".tgz")) ?? "";
run("npm", ["install", "--silent", "--no-save", "--prefix", packed, join(packed, archive)], packed);
if (updateFrom) makeAndUpdate(updateFrom);
else makeNew();
// A fresh app has no lockfile yet.
install();
if (args.includes("--shadcn")) {
  const web = join(app, "apps/web");
  const [command, ...runner] = tool === "bun" ? ["bunx", "--bun"] : ["pnpm", "exec"];
  run(command ?? "", [...runner, "shadcn", "add", "--all", "--yes", "--overwrite"], web);
  // shadcn also ends well when it stopped at a question and added nothing.
  const folderOf = existsSync(join(web, "src")) ? "src/components/ui" : "components/ui";
  const added = readdirSync(join(web, folderOf)).length;
  if (added < 20) {
    console.error(`shadcn added only ${added} components. The app is in ${app}`);
    process.exit(1);
  }
  // As the pre-commit hook would.
  run(tool, ["run", "format"], app);
}
run("git", ["add", "--all"], app);
gate();

if (roundTrip.length > 0) {
  commit();
  for (const feature of roundTrip) run("node", [cli, "remove", feature], app);
  install();
  gate();
  for (const feature of roundTrip) run("node", [cli, "add", feature], app);
  install();
  // The package manager may resolve transitive versions differently when packages come back, so
  // lockfiles are left out. Every package.json, which Defect writes, must be exactly as it was.
  const status = ["status", "--porcelain", "--", ".", ":!pnpm-lock.yaml", ":!bun.lock"];
  const changed = spawnSync("git", status, { cwd: app, encoding: "utf8" }).stdout.trim();
  if (changed) {
    console.error(`Adding the features back did not restore the app:\n${changed}`);
    process.exit(1);
  }
  gate();
}
if (webOnly) await openTheWebApp();
else if (flag("--web") !== "none") await signInThroughTheWebApp();
if (args.includes("--images")) await signInThroughTheImages();
if (process.exitCode !== 1) rmSync(folder, { recursive: true, force: true });
