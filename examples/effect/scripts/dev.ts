// Runs the whole app for development: the services in compose.yaml, then every `dev:` script.
// Postgres is left out if DATABASE_URL is someone's own. The other services start all the same.
// With --services it starts only the services, for the integration tests.
// To add a service, such as a mail catcher, add it to compose.yaml. To add a program, add a dev: script.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";

const root = join(import.meta.dirname, "..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");

function stop(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** Whether DATABASE_URL is the Postgres in compose.yaml. Any other is someone's own, and is left alone. */
function usesComposePostgres(): boolean {
  const address = process.env.DATABASE_URL;
  if (address === undefined || !URL.canParse(address)) return false;
  const { hostname, port } = new URL(address);
  return ["127.0.0.1", "localhost"].includes(hostname) && read("compose.yaml").includes(`127.0.0.1:${port}:5432`);
}

/** The services in compose.yaml, read without Docker, so that nobody needs it to start none. */
function namedServices(): string[] {
  const [, services = ""] = read("compose.yaml").split(/^services:$/m);
  const [section = ""] = services.split(/^[^\s#]/m);
  return [...section.matchAll(/^ {2}([\w.-]+):/gm)].map((match) => match[1] ?? "");
}

const { scripts }: { scripts: Record<string, string> } = JSON.parse(read("package.json"));

const docker = (args: string[], quiet = false) =>
  spawnSync("docker", args, { cwd: root, stdio: quiet ? "ignore" : "inherit" });

function startServices(): void {
  const ownPostgres = !usesComposePostgres();
  if (ownPostgres) console.log("Using the database at DATABASE_URL, so the Postgres in compose.yaml is not started.");
  const names = namedServices().filter((name) => !(ownPostgres && name === "postgres"));
  if (names.length === 0) return;
  const what = `This app needs Docker for ${names.join(" and ")}. It is`;
  const others = ownPostgres
    ? "Or take what you do not need out of compose.yaml."
    : "Or set DATABASE_URL in .env to a Postgres of your own.";
  const tool = "bun" in process.versions ? "bun" : "pnpm";
  const webOnly =
    "dev:web" in scripts && !process.argv.includes("--services")
      ? `\nTo work on pages that need no data, run "${tool} run dev:web". It starts only the web app, without Docker.`
      : "";
  const own = `${others}${webOnly}`;
  if (docker(["compose", "version"], true).status !== 0) {
    stop(`${what} not installed. Get it from https://docker.com. ${own}`);
  }
  if (docker(["info"], true).status !== 0) stop(`${what} not running. Open it, and run this again. ${own}`);
  // Scaled to none, and not left unnamed: naming the others would also start those behind a profile.
  const without = ownPostgres ? ["--scale", "postgres=0"] : [];
  if (docker(["compose", "up", "--detach", "--wait", ...without]).status !== 0) {
    stop("The services did not start. Docker says why above. If a port is taken, change it in compose.yaml and .env.");
  }
}

// Someone who has just cloned the app has no .env yet.
if (!existsSync(join(root, ".env"))) copyFileSync(join(root, ".env.example"), join(root, ".env"));
// Variables that are already set win.
loadEnvFile(join(root, ".env"));

startServices();

if (!process.argv.includes("--services")) {
  const names = Object.keys(scripts).filter((name) => name.startsWith("dev:"));
  // Unless told how many, pnpm runs only as many at once as the machine has cores, and the rest never start.
  const [tool, args] =
    "bun" in process.versions
      ? ["bun", ["run", "--parallel", ...names]]
      : ["pnpm", ["run", `--workspace-concurrency=${names.length}`, "/^dev:/"]];
  const programs = spawn(tool, args, { cwd: root, stdio: "inherit" });
  // Ctrl+C reaches the programs by itself. This waits for them to finish, and passes on any other stop.
  process.on("SIGINT", () => undefined);
  process.on("SIGTERM", () => programs.kill("SIGTERM"));
  programs.on("exit", (code) => process.exit(code ?? 0));
}
