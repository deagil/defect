import { eq } from "drizzle-orm";
import { z } from "zod";
import { defineAction } from "../core/action.js";
import { err, ok } from "../core/result.js";
import { invoices } from "../db/schema.js";
import { invoicePayout } from "../workflows/invoice-payout.workflow.js";

export const invoicesApprove = defineAction({
  name: "invoices.approve",
  kind: "write",
  auth: "session",
  permission: "invoices.approve",
  description: "Approve an open invoice and start its payout.",
  input: z.object({ invoiceId: z.string().min(1) }),
  output: z.object({ invoiceId: z.string(), status: z.literal("approved"), approvedBy: z.string() }),
  events: ["invoices.approved"],
  handler: async (ctx, input) => {
    if (!ctx.actorId) return err("unauthenticated", "Sign in required");
    const thisInvoice = eq(invoices.id, input.invoiceId);

    // The lock makes a second approver wait, then see that the invoice is no longer open.
    const [invoice] = await ctx.db.select().from(invoices).where(thisInvoice).for("update");
    if (!invoice) return err("not_found", `Invoice ${input.invoiceId} was not found`);
    if (invoice.status !== "open") return err("conflict", `Invoice ${invoice.id} is already ${invoice.status}`);

    await ctx.db.update(invoices).set({ status: "approved", approvedBy: ctx.actorId }).where(thisInvoice);
    ctx.emit("invoices.approved", { invoiceId: invoice.id });
    ctx.startWorkflow(invoicePayout, `invoice-payout:${invoice.id}`, {
      invoiceId: invoice.id,
      amountCents: invoice.amountCents,
    });
    return ok({ invoiceId: invoice.id, status: "approved" as const, approvedBy: ctx.actorId });
  },
});
