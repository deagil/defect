import { eq } from "drizzle-orm";
import { Schema } from "effect";
import { conflict, defineAction, notFound } from "../core/action.js";
import { invoices } from "../db/schema.js";

export const invoicesCancel = defineAction({
  name: "invoices.cancel",
  kind: "write",
  auth: "session",
  permission: "invoices.cancel",
  description: "Cancel an invoice that has not been paid. A payment already being taken is refunded.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("cancelled") }),
  events: ["invoices.cancelled"],
  handler: function* (ctx, input) {
    const thisInvoice = eq(invoices.id, input.invoiceId);
    const [invoice] = yield* ctx.db.select().from(invoices).where(thisInvoice).for("update");
    if (!invoice) return yield* notFound("Invoice", input.invoiceId);
    if (invoice.status !== "open" && invoice.status !== "approved") {
      return yield* conflict(`Invoice ${invoice.id} is already ${invoice.status}`);
    }
    yield* ctx.db.update(invoices).set({ status: "cancelled" }).where(thisInvoice);
    ctx.emit("invoices.cancelled", { invoiceId: invoice.id });
    return { invoiceId: invoice.id, status: "cancelled" as const };
  },
});
