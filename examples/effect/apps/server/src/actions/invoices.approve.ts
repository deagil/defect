import { eq } from "drizzle-orm";
import { Schema } from "effect";
import { conflict, defineAction, notFound } from "../core/action.js";
import { invoices } from "../db/schema.js";
import { invoicePayout } from "../workflows/invoice-payout.workflow.js";

export const invoicesApprove = defineAction({
  name: "invoices.approve",
  kind: "write",
  auth: "session",
  permission: "invoices.approve",
  description: "Approve an open invoice and start its payout.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("approved"), approvedBy: Schema.String }),
  events: ["invoices.approved"],
  handler: function* (ctx, input) {
    const thisInvoice = eq(invoices.id, input.invoiceId);

    // The lock makes a second approver wait, then see that the invoice is no longer open.
    const [invoice] = yield* ctx.db.select().from(invoices).where(thisInvoice).for("update");
    if (!invoice) return yield* notFound("Invoice", input.invoiceId);
    if (invoice.status !== "open") return yield* conflict(`Invoice ${invoice.id} is already ${invoice.status}`);

    yield* ctx.db.update(invoices).set({ status: "approved", approvedBy: ctx.actorId }).where(thisInvoice);
    ctx.emit("invoices.approved", { invoiceId: invoice.id });
    yield* ctx.startWorkflow(invoicePayout, { invoiceId: invoice.id, amountCents: invoice.amountCents });
    return { invoiceId: invoice.id, status: "approved" as const, approvedBy: ctx.actorId };
  },
});
