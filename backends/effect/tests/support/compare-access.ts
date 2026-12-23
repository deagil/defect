import { Context, Effect } from "effect";
import type { PgTable } from "drizzle-orm/pg-core";
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { expect } from "vitest";
import { Sight } from "../../src/core/context.js";
// defect:multi-tenant
import { scopeToOrg } from "../../src/core/tenancy.js";
// defect:end multi-tenant
import { AppDb } from "../../src/db/client.js";

// defect:multi-tenant
// Everyone who sees a record sees which organisation it is in.
const identity = ["orgId"];
// defect:end multi-tenant
// defect:single-tenant
// const identity: string[] = [];
// defect:end single-tenant

type Row = Record<string, unknown>;
type Selecting = { table: PgTable; select: () => Effect.Effect<Row[], EffectDrizzleQueryError, Sight> };

/**
 * Checks access rules against a plain statement of what each person should see. The types refuse a
 * broken rule, but not one that says the wrong thing, so call it on data scrambled many times over:
 * a rule that only looks right gives itself away on some of it.
 *
 * `expected` gives, for each record the person may see, its id and its fields.
 */
export const compareAccess = Effect.fn("compareAccess")(function* (
  access: Selecting,
  people: readonly string[],
  expected: (person: string) => Record<string, readonly string[]>,
) {
  for (const id of people) {
    // defect:multi-tenant
    const asker = { id, grants: undefined, orgId: "org" };
    const raw = scopeToOrg(yield* AppDb, "org");
    // defect:end multi-tenant
    // defect:single-tenant
    // const asker = { id, grants: undefined };
    // const raw = yield* AppDb;
    // defect:end single-tenant
    const sight = Context.make(Sight, { raw, reach: { asker, everyRow: [] } });
    const rows = yield* access.select().pipe(Effect.provideContext(sight));
    const seen = Object.fromEntries(rows.map((row) => [String(row.id), Object.keys(row).toSorted()]));
    const wanted = Object.fromEntries(
      Object.entries(expected(id)).map(([key, fields]) => [key, [...fields, ...identity].toSorted()]),
    );
    expect(seen, `what ${id} sees`).toEqual(wanted);
  }
});
