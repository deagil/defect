import { eq } from "drizzle-orm";
import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { descending, pageInput, pageOutput } from "../core/paging.js";
import { invoices } from "../db/schema.js";

const Status = Schema.Literals(invoices.status.enumValues);

export const invoicesList = defineAction({
  name: "invoices.list",
  kind: "read",
  http: "GET /invoices",
  access: invoiceAccess.list,
  label: { running: "Listing invoices", done: "Listed invoices" },
  description:
    "The invoices the caller may see: their own, and every one for people who approve or cancel them. " +
    "Only the latter get the payment note.",
  input: Schema.Struct({
    status: Schema.optionalKey(Status),
    ...pageInput,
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
    ...pageOutput,
  }),
  handler: function* ({ status, ...page }) {
    const { rows, nextCursor } = yield* invoiceAccess.page({
      ...page,
      where: status && eq(invoices.status, status),
      by: descending(invoices.id),
    });
    return { invoices: rows, nextCursor };
  },
});
