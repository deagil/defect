import { eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { defineAction, failure } from "../core/action.js";
import { invoices } from "../db/schema.js";
import { InvoicePayout } from "../workflows/invoice-payout.workflow.js";

export const invoicesApprove = defineAction({
  name: "invoices.approve",
  kind: "write",
  auth: "session",
  permission: "invoices.approve",
  description: "Approve an open invoice and start its payout.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("approved"), approvedBy: Schema.String }),
  events: ["invoices.approved"],
  handler: Effect.fn("invoices.approve")(function* (ctx, input) {
    if (!ctx.actorId) return yield* failure("unauthenticated", "Sign in required");
    const thisInvoice = eq(invoices.id, input.invoiceId);

    // The lock makes a second approver wait, then see that the invoice is no longer open.
    const [invoice] = yield* ctx.db.select().from(invoices).where(thisInvoice).for("update");
    if (!invoice) return yield* failure("not_found", `Invoice ${input.invoiceId} was not found`);
    if (invoice.status !== "open") {
      return yield* failure("conflict", `Invoice ${invoice.id} is already ${invoice.status}`);
    }

    yield* ctx.db.update(invoices).set({ status: "approved", approvedBy: ctx.actorId }).where(thisInvoice);
    ctx.emit("invoices.approved", { invoiceId: invoice.id });
    yield* ctx.startWorkflow(InvoicePayout, { invoiceId: invoice.id, amountCents: invoice.amountCents });
    return { invoiceId: invoice.id, status: "approved" as const, approvedBy: ctx.actorId };
  }),
});
