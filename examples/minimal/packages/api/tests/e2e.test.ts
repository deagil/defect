import { describe, expect, it } from "vitest";
import { actions } from "../src/actions/index.js";
import { runAction } from "../src/core/runner.js";
import { createDb, createPool } from "../src/db/client.js";
import { migrate } from "../src/db/migrate.js";

const databaseUrl = process.env.DATABASE_URL ?? "postgres://dstack:dstack@127.0.0.1:5432/dstack_test";

describe("e2e health", () => {
  it("runs health.get against postgres", async () => {
    await migrate(databaseUrl);
    const pool = createPool(databaseUrl);
    const db = createDb(pool);
    const result = await runAction(db, actions, "health.get", { ping: "pong" }, {
      actorId: null,
      requestId: "e2e",
      idempotencyKey: null,
    });
    expect(result.ok).toBe(true);
    await pool.end();
  });
});
