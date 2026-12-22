import { desc, eq } from "drizzle-orm";
import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
import { invoices } from "../db/schema.js";

const Status = Schema.Literals(invoices.status.enumValues);

export const invoicesList = defineAction({
  name: "invoices.list",
  kind: "read",
  http: "GET /invoices",
  access: invoiceAccess.list,
  description: "The invoices the caller may see: their own, and every one for people who approve or cancel them.",
  input: Schema.Struct({
    status: Schema.optionalKey(Status),
    limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  }),
  output: Schema.Struct({
    invoices: Schema.Array(Schema.Struct({ id: Schema.String, status: Status, amountCents: Schema.Int })),
  }),
  handler: function* ({ status, limit = 50 }) {
    const db = yield* ReadDb;
    const rows = yield* db
      .select()
      .from(invoices)
      .where(status && eq(invoices.status, status))
      .orderBy(desc(invoices.id))
      .limit(limit);
    return { invoices: rows };
  },
});
