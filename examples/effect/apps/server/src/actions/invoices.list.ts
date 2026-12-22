import { desc, eq } from "drizzle-orm";
import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { invoices } from "../db/schema.js";

const Status = Schema.Literals(invoices.status.enumValues);

export const invoicesList = defineAction({
  name: "invoices.list",
  kind: "read",
  http: "GET /invoices",
  access: invoiceAccess.list,
  description:
    "The invoices the caller may see: their own, and every one for people who approve or cancel them. " +
    "Only the latter get the payment note.",
  input: Schema.Struct({
    status: Schema.optionalKey(Status),
    limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  }),
  output: Schema.Struct({
    invoices: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        status: Status,
        amountCents: Schema.Int,
        paymentNote: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  }),
  handler: function* ({ status, limit = 50 }) {
    const rows = yield* invoiceAccess.select({
      where: status && eq(invoices.status, status),
      orderBy: desc(invoices.id),
      limit,
    });
    return { invoices: rows };
  },
});
