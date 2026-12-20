import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool } from "../../src/db/client.js";
import { temporaryDatabase } from "../support/database.js";

function startWorker(url: string, mode: "crash" | "finish") {
  const flags = "bun" in process.versions ? [] : ["--import", "tsx"];
  const script = join(import.meta.dirname, "../support/recovery-worker.ts");
  const child: ChildProcess = spawn(process.execPath, [...flags, script, url, mode], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  const readyToCrash = Promise.withResolvers<undefined>();
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
    if (output.includes("ready to crash")) readyToCrash.resolve(undefined);
  });
  return { child, output: () => output, readyToCrash: readyToCrash.promise, exited: once(child, "exit") };
}

describe("workflow recovery", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  let finished: ReturnType<typeof startWorker>;

  beforeAll(async () => {
    database = await temporaryDatabase();
    pool = createPool(database.url);
    await pool.query("CREATE TABLE step_runs (step text NOT NULL)");

    const crashed = startWorker(database.url, "crash");
    await crashed.readyToCrash;
    crashed.child.kill("SIGKILL");
    await crashed.exited;

    finished = startWorker(database.url, "finish");
    await finished.exited;
  }, 120_000);
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it("finishes in a new process without repeating the completed step", async () => {
    expect(finished.output()).toContain("finished second");
    const { rows } = await pool.query<{ step: string }>("SELECT step FROM step_runs");
    expect(rows.map((row) => row.step)).toEqual(["first", "second"]);
  });
});
