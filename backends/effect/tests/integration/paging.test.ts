import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
// defect:feature workflows
import { WorkflowEngine } from "effect/workflow";
// defect:end workflows
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { ReadDb } from "../../src/core/context.js";
import { httpStatus } from "../../src/core/failures.js";
import { signedIn } from "../../src/core/links.js";
import { ascending, descending, paged, pageInput, pageOutput } from "../../src/core/paging.js";
import { defineAccess } from "../../src/core/record-access.js";
import { runAction } from "../../src/core/runner.js";
import { createPool, databaseLayer } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
// defect:multi-tenant
import { addOrg } from "../support/access.js";
// defect:end multi-tenant
import { temporaryDatabase } from "../support/database.js";

// defect:multi-tenant
const org = { orgId: text("org_id").notNull().default("org") };
// defect:end multi-tenant
// defect:single-tenant
// const org = {};
// defect:end single-tenant

const notes = pgTable("notes", {
  id: text("id").primaryKey(),
  topic: text("topic").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  ...org,
});
const offers = pgTable("offers", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  price: integer("price").notNull(),
  ...org,
});
/** Everyone sees each offer, but the price only of public ones. */
const offerAccess = defineAccess(offers, {
  anyone: { who: signedIn, view: ["status"] },
  open: { who: signedIn, when: { status: "public" }, view: ["status", "price"] },
});

const common = { kind: "read", description: "x" } as const;
const Notes = Schema.Struct({ ids: Schema.Array(Schema.String), ...pageOutput });
const orders = {
  newest: descending(notes.createdAt, notes.id),
  oldest: ascending(notes.createdAt, notes.id),
  ended: descending(notes.endedAt, notes.id),
};

const actions = actionRegistry([
  defineAction({
    ...common,
    name: "notes.list",
    http: "GET /notes",
    access: "public",
    input: Schema.Struct({ sort: Schema.Literals(["newest", "oldest", "ended"]), ...pageInput }),
    output: Notes,
    handler: function* ({ sort, ...input }) {
      const db = yield* ReadDb;
      const { rows, nextCursor } = yield* paged(input, orders[sort], (page) =>
        db
          .select({ id: notes.id, pageKey: page.key })
          .from(notes)
          .where(page.after)
          .orderBy(...page.orderBy)
          .limit(page.limit),
      );
      return { ids: rows.map((row) => row.id), nextCursor };
    },
  }),
  defineAction({
    ...common,
    name: "offers.list",
    http: "GET /offers",
    access: offerAccess.list,
    input: Schema.Struct({ byPrice: Schema.Boolean, ...pageInput }),
    output: Schema.Struct({
      offers: Schema.Array(Schema.Struct({ id: Schema.String, price: Schema.optionalKey(Schema.Int) })),
      ...pageOutput,
    }),
    handler: function* ({ byPrice, ...page }) {
      const by = byPrice ? descending(offers.price, offers.id) : ascending(offers.id);
      const { rows, nextCursor } = yield* offerAccess.page({ ...page, by });
      return { offers: rows, nextCursor };
    },
  }),
  ...[
    { name: "text.paged", http: "GET /text/paged", input: Schema.Struct({ size: Schema.Int, ...pageInput }) } as const,
    { name: "text.plain", http: "GET /text/plain", input: Schema.Struct({ size: Schema.Int }) } as const,
    {
      name: "text.small",
      http: "GET /text/small",
      input: Schema.Struct({ size: Schema.Int }),
      maxResultBytes: 10,
    } as const,
  ].map((spec) =>
    defineAction({
      ...common,
      ...spec,
      access: "public",
      output: Schema.String,
      handler: ({ size }) => Effect.succeed("é".repeat(size)),
    }),
  ),
  defineAction({
    name: "text.write",
    kind: "write",
    http: "POST /text",
    description: "x",
    access: "public",
    input: Schema.Struct({ size: Schema.Int }),
    output: Schema.String,
    handler: ({ size }) => Effect.succeed("x".repeat(size)),
  }),
]);

describe("lists in pages", () => {
  let database: Awaited<ReturnType<typeof temporaryDatabase>>;
  let pool: ReturnType<typeof createPool>;
  const start = () =>
    ManagedRuntime.make(
      Layer.mergeAll(
        databaseLayer(database.url),
        // defect:feature workflows
        WorkflowEngine.layerMemory,
        // defect:end workflows
      ),
    );
  let runtime: ReturnType<typeof start>;

  const call = (name: string, input: object) =>
    runtime.runPromise(
      runAction(actions, name, input, {
        actorId: "ann",
        // defect:multi-tenant
        orgId: "org",
        // defect:end multi-tenant
        requestId: "r",
        idempotencyKey: crypto.randomUUID(),
        via: "http",
      }),
    );
  const page = async (input: object) => {
    const result = await call("notes.list", input);
    if (!result.ok) throw new Error(result.error.message);
    return Schema.decodeUnknownSync(Notes)(result.value);
  };
  /** Every page in turn, with something happening after each. */
  const walk = async (sort: string, limit: number, between: () => Promise<unknown> = () => Promise.resolve()) => {
    const pages: (readonly string[])[] = [];
    let cursor: string | null | undefined;
    while (cursor !== null) {
      const next = await page({ sort, limit, ...(cursor === undefined ? {} : { cursor }) });
      pages.push(next.ids);
      cursor = next.nextCursor;
      await between();
    }
    return pages;
  };
  const addNote = () => pool.query("INSERT INTO notes (id, created_at) VALUES (gen_random_uuid()::text, now())");
  const offersOf = async (input: object) => {
    const result = await call("offers.list", input);
    return result.ok ? result.value : result.error;
  };
  const refusal = async (cursor: string, sort = "newest") => {
    const result = await call("notes.list", { sort, cursor });
    return result.ok ? "accepted" : `${result.error.code}: ${result.error.message}`;
  };

  beforeAll(async () => {
    database = await temporaryDatabase();
    await migrate(database.url);
    pool = createPool(database.url);
    await pool.query(`
      INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
        VALUES ('ann', 'Ann', 'ann@example.com', true, now(), now());
      CREATE TABLE notes (id text PRIMARY KEY, topic text NOT NULL DEFAULT 'x', created_at timestamptz NOT NULL,
        ended_at timestamptz);
      CREATE TABLE offers (id text PRIMARY KEY, status text NOT NULL, price integer NOT NULL);
    `);
    // defect:multi-tenant
    await addOrg(pool, "org", ["ann"]);
    for (const table of ["notes", "offers"]) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN org_id text NOT NULL DEFAULT 'org'`);
    }
    // defect:end multi-tenant
    runtime = start();
  });
  beforeEach(async () => {
    // b, c and d are within one millisecond, and c and d at the same moment.
    await pool.query(`
      TRUNCATE notes, offers;
      INSERT INTO notes (id, created_at) VALUES ('a', '2026-01-01 10:00:00.000001Z'), ('b', '2026-01-01 10:00:01.000100Z'),
        ('c', '2026-01-01 10:00:01.000200Z'), ('d', '2026-01-01 10:00:01.000200Z'), ('e', '2026-01-01 10:00:02Z');
      INSERT INTO offers VALUES ('o1', 'public', 10), ('o2', 'draft', 20), ('o3', 'public', 30), ('o4', 'public', 5);
    `);
  });
  afterAll(async () => {
    await runtime.dispose();
    await pool.end();
    await database.drop();
  });

  it.each([1, 2, 3, 5, 200])("gives every row once, in order, %i at a time", async (limit) => {
    expect((await walk("newest", limit)).flat()).toEqual(["e", "d", "c", "b", "a"]);
    expect((await walk("oldest", limit)).flat()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("has no next page when the last one is exactly full", async () => {
    expect(await walk("newest", 5)).toHaveLength(1);
    await pool.query("TRUNCATE notes");
    expect(await page({ sort: "newest" })).toEqual({ ids: [], nextCursor: null });
  });

  it("neither repeats nor misses a row when new ones arrive between pages", async () => {
    expect(await walk("newest", 2, addNote)).toEqual([["e", "d"], ["c", "b"], ["a"]]);
  });

  it("goes on after a row that has been deleted", async () => {
    const { nextCursor } = await page({ sort: "newest", limit: 2 });
    await pool.query("DELETE FROM notes WHERE id = 'd'");
    expect(await page({ sort: "newest", cursor: nextCursor })).toEqual({ ids: ["c", "b", "a"], nextCursor: null });
  });

  it("refuses a cursor that is made up, or from a list sorted another way", async () => {
    const { nextCursor } = await page({ sort: "newest", limit: 1 });
    const cursor = nextCursor ?? "";
    const parts: unknown[] = JSON.parse(Buffer.from(cursor, "base64url").toString());
    const forged = (...values: unknown[]) => Buffer.from(JSON.stringify([parts[0], ...values])).toString("base64url");
    const bad = "invalid_input: This cursor is not from this list. Leave it out to start from the first page.";
    expect(await refusal(cursor)).toBe("accepted");
    expect(await refusal(cursor, "oldest")).toBe(bad);
    for (const made of [
      "",
      "nonsense",
      forged(),
      forged("e"),
      forged(1, 2),
      forged("not a date", "e"),
      forged("'", "\0"),
    ]) {
      expect(await refusal(made)).toBe(bad);
    }
  });

  it("refuses a limit out of range", async () => {
    for (const limit of [0, 201, 1.5]) {
      expect(await call("notes.list", { sort: "newest", limit })).toMatchObject({ error: { code: "invalid_input" } });
    }
  });

  it("fails rather than leave out rows without a value to sort by", async () => {
    expect(await call("notes.list", { sort: "ended" })).toMatchObject({ error: { code: "internal" } });
  });

  it("pages through a table with access rules, still without the hidden fields", async () => {
    const first = await offersOf({ byPrice: false, limit: 2 });
    expect(first).toMatchObject({ offers: [{ id: "o1", price: 10 }, { id: "o2" }] });
    expect(JSON.stringify(first)).not.toContain("20");
    const cursor = String(Reflect.get(Object(first), "nextCursor"));
    expect(await offersOf({ byPrice: false, limit: 2, cursor })).toEqual({
      offers: [
        { id: "o3", price: 30 },
        { id: "o4", price: 5 },
      ],
      nextCursor: null,
    });
    // Sorted by a field that is hidden for o2, which would otherwise give it away.
    expect(await offersOf({ byPrice: true })).toMatchObject({ offers: [{ id: "o3" }, { id: "o1" }, { id: "o4" }] });
  });

  describe("a result that is too large", () => {
    const size = 60_000; // 120 KB, since each letter takes two bytes.
    it.each([
      [
        "text.paged",
        "The result is 118 KB, and text.paged returns 100 KB at most. Ask for fewer with limit, then for the rest with cursor.",
      ],
      ["text.plain", "The result is 118 KB, and text.plain returns 100 KB at most. Ask for less with size."],
    ])("is refused by %s, which says how to get less", async (name, message) => {
      const result = await call(name, { size });
      expect(result).toEqual({ ok: false, error: { code: "result_too_large", message } });
      expect(httpStatus(result)).toBe(422);
      expect(await call(name, { size: size / 2 })).toMatchObject({ ok: true });
    });

    it("goes by the action's own limit if it has one", async () => {
      expect(await call("text.small", { size: 4 })).toMatchObject({ ok: true });
      expect(await call("text.small", { size: 5 })).toMatchObject({ error: { code: "result_too_large" } });
    });

    it("is no reason to refuse a write, which has already happened", async () => {
      expect(await call("text.write", { size: 200_000 })).toMatchObject({ ok: true });
    });
  });
});
